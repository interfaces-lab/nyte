import type { Connection } from "@nyte-ai/sdk/connect";
import { comparePaths } from "@nyte-ai/sdk/view";
import { first } from "@nyte-ai/sdk/server";
import type { Events, WorkspaceFile, WorkspaceRepository } from "@nyte-ai/sdk/server";
import type { TreeFeed } from "./tree-feed.ts";
import { preloadWorkspace } from "./app-commands.ts";
import { errorMessage } from "../../shared/error-message.ts";
import { toLocalPath, toRepoPath } from "./git.ts";

interface WorkspaceSnapshot {
  readonly listed: boolean;
  readonly files: readonly string[];
  readonly repository: WorkspaceRepository | null;
  readonly changes: readonly WorkspaceFile[];
  readonly failure: string | null;
}

export interface WorkspaceFeed {
  readonly subscribe: (listener: () => void) => () => void;
  readonly get: () => WorkspaceSnapshot;
  readonly attachTree: (feed: TreeFeed) => () => void;
  readonly start: () => () => void;
  /**
   * The children of one folder the listing doesn't look into, such as one git ignores, by path
   * from the workspace's root, a folder's with its trailing `/`.
   */
  readonly listFolder: (directory: string, signal: AbortSignal) => Promise<readonly string[]>;
}

export function createWorkspaceFeed(connection: Connection, folder: string): WorkspaceFeed {
  const listeners = new Set<() => void>();
  const trees = new Set<TreeFeed>();
  const listedPaths = new Set<string>();
  const ignoredPaths = new Set<string>();
  const changeMap = new Map<string, WorkspaceFile>();
  let listed = false;
  let watched = false;
  let repository: WorkspaceRepository | null = null;
  let failure: string | null = null;
  let files: readonly string[] = [];
  let sortedChanges: readonly WorkspaceFile[] = [];
  let changesDirty = false;
  let warmed = false;

  let snapshot: WorkspaceSnapshot = {
    listed,
    files,
    repository: null,
    changes: sortedChanges,
    failure: null,
  };

  const emit = (): void => {
    if (changesDirty) {
      sortedChanges = [...changeMap.values()].toSorted((left, right) =>
        left.path.localeCompare(right.path),
      );
      changesDirty = false;
    }

    snapshot = {
      listed,
      files,
      repository,
      changes: sortedChanges,
      failure,
    };

    for (const listener of listeners) listener();
  };

  const take = (event: Events<"files.watch">): void => {
    const first = !listed;
    let added = event.files ?? [];
    let hidden = event.ignored ?? [];
    let removed = event.removed ?? [];

    if (event.from === undefined && !first) {
      const now = new Set([...added, ...hidden]);

      removed = [...listedPaths, ...ignoredPaths].filter((path) => !now.has(path));
      added = added.filter((path) => !listedPaths.has(path));
      hidden = hidden.filter((path) => !ignoredPaths.has(path));
    }

    for (const path of added) {
      listedPaths.add(path);
      ignoredPaths.delete(path);
    }

    for (const path of hidden) {
      ignoredPaths.add(path);
      listedPaths.delete(path);
    }

    for (const path of removed) {
      listedPaths.delete(path);
      ignoredPaths.delete(path);
    }

    const addedFiles = added.filter((path) => !path.endsWith("/"));
    const left = new Set([...hidden, ...removed]);

    files = first
      ? addedFiles
      : mergeSorted(left.size === 0 ? files : files.filter((path) => !left.has(path)), addedFiles);
    listed = true;

    for (const tree of trees) {
      tree.files({ snapshot: first, files: added, ignored: hidden, removed });
    }
  };

  const start = (): (() => void) => {
    const controller = new AbortController();

    void (async () => {
      for await (const event of connection.watch(
        "files.watch",
        { folder },
        { signal: controller.signal },
      )) {
        take(event);
        failure = null;
        emit();

        if (!warmed && files.length > 0) {
          warmed = true;
          requestIdleCallback(() => preloadWorkspace(connection, folder, files, controller.signal));
        }
      }
    })().catch((cause: unknown) => {
      if (controller.signal.aborted) return;
      failure = errorMessage(cause);
      emit();
    });

    void (async () => {
      for await (const event of connection.watch(
        "git.watch",
        { folder },
        { signal: controller.signal },
      )) {
        watched = true;
        repository = event.repository ?? null;
        changeMap.clear();
        changesDirty = true;

        for (const file of event.files) {
          const local = toLocalPath(file.path, folder, repository);

          if (local !== null) changeMap.set(local, { ...file, path: local });
        }

        for (const tree of trees) tree.status(event);
        emit();
      }
    })().catch(() => undefined);

    return () => controller.abort();
  };

  return {
    subscribe(listener) {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
    get: () => snapshot,
    attachTree(feed) {
      trees.add(feed);
      if (listed) {
        feed.files({
          snapshot: true,
          files: [...listedPaths],
          ignored: [...ignoredPaths],
          removed: [],
        });
      }
      if (watched) {
        feed.status({
          ...(repository === null ? {} : { repository }),
          files: [...changeMap.values()].map((file) => ({
            ...file,
            path: toRepoPath(file.path, folder, repository),
          })),
        });
      }

      return () => {
        trees.delete(feed);
      };
    },
    start,
    async listFolder(directory, signal) {
      const prefix = directory.endsWith("/") ? directory : `${directory}/`;
      const event = await first(
        connection,
        "files.watch",
        { folder: `${folder.replace(/\/+$/u, "")}/${prefix.slice(0, -1)}` },
        { signal },
      );

      return [...(event.files ?? []), ...(event.ignored ?? [])]
        .filter((path) => !path.slice(0, -1).includes("/"))
        .map((path) => `${prefix}${path}`)
        .toSorted(comparePaths);
    },
  };
}

function mergeSorted(held: readonly string[], added: readonly string[]): readonly string[] {
  if (added.length === 0) return held;
  const merged: string[] = [];
  let at = 0;

  for (const path of added) {
    for (
      let kept = held[at];
      kept !== undefined && comparePaths(kept, path) < 0;
      kept = held[++at]
    ) {
      merged.push(kept);
    }
    if (held[at] !== path) merged.push(path);
  }

  return merged.concat(held.slice(at));
}
