import type { Connection } from "@nyte-ai/sdk/connect";
import { comparePaths, mergePaths } from "@nyte-ai/sdk/view";
import type { Events, Result, WorkspaceFile, WorkspaceRepository } from "@nyte-ai/sdk/server";
import type { TreeFeed } from "./tree-feed.ts";
import { preloadWorkspace } from "./app-commands.ts";
import { createExpansionMemory } from "./explorer-expansion.ts";
import type { ExpansionMemory } from "./explorer-expansion.ts";
import { errorMessage } from "../../shared/error-message.ts";
import { toLocalPath, toRepoPath } from "./git.ts";

interface WorkspaceSnapshot {
  /** There are rows to draw, though the whole listing may still be on its way. */
  readonly listed: boolean;
  readonly loading: boolean;
  readonly files: readonly string[];
  readonly repository: WorkspaceRepository | null;
  readonly changes: readonly WorkspaceFile[];
  readonly failure: string | null;
}

export interface WorkspaceFeed {
  readonly expansion: ExpansionMemory;
  readonly subscribe: (listener: () => void) => () => void;
  readonly get: () => WorkspaceSnapshot;
  readonly attachTree: (feed: TreeFeed) => () => void;
  readonly start: () => () => void;
  readonly listFolder: (directory: string, signal: AbortSignal) => Promise<readonly string[]>;
}

export function createWorkspaceFeed(connection: Connection, folder: string): WorkspaceFeed {
  const expansion = createExpansionMemory(folder);
  const listeners = new Set<() => void>();
  const trees = new Set<TreeFeed>();
  const listedPaths = new Set<string>();
  const ignoredPaths = new Set<string>();
  const changeMap = new Map<string, WorkspaceFile>();
  let listed = false;
  let preview: Result<"files.list"> | undefined;
  let watched = false;
  let repository: WorkspaceRepository | null = null;
  let failure: string | null = null;
  let files: readonly string[] = [];
  let sortedChanges: readonly WorkspaceFile[] = [];
  let changesDirty = false;
  let warmed = false;

  let snapshot: WorkspaceSnapshot = {
    listed,
    loading: true,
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
      listed: listed || preview !== undefined,
      loading: !listed && failure === null,
      files,
      repository,
      changes: sortedChanges,
      failure,
    };

    for (const listener of listeners) listener();
  };

  const showPreview = (
    tree: TreeFeed,
    { files: shown = [], ignored = [] }: NonNullable<typeof preview>,
  ): void => {
    const closed = ignored.filter((path) => path.endsWith("/"));

    tree.files({
      snapshot: true,
      preview: true,
      files: shown,
      ignored: ignored.filter(
        (path) => !closed.some((directory) => path !== directory && path.startsWith(directory)),
      ),
      removed: [],
    });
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

    files = first ? addedFiles : mergePaths(files, addedFiles, new Set([...hidden, ...removed]));
    listed = true;
    preview = undefined;

    for (const tree of trees) {
      tree.files({ snapshot: first, files: added, ignored: hidden, removed });
    }
  };

  const start = (): (() => void) => {
    const controller = new AbortController();

    connection
      .call(
        "files.list",
        { folder, paths: [...expansion.folders()] },
        { signal: controller.signal },
      )
      .then(
        (entries) => {
          if (listed) return;
          preview = entries;
          files = entries.files?.filter((path) => !path.endsWith("/")) ?? [];

          for (const tree of trees) showPreview(tree, entries);
          emit();
        },
        () => undefined,
      );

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
    expansion,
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
      } else if (preview !== undefined) {
        showPreview(feed, preview);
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
      const path = directory.endsWith("/") ? directory : `${directory}/`;
      const { files: listing = [], ignored = [] } = await connection.call(
        "files.list",
        { folder: `${folder.replace(/\/+$/u, "")}/${path.slice(0, -1)}` },
        { signal },
      );

      return [...listing, ...ignored].map((name) => `${path}${name}`).toSorted(comparePaths);
    },
  };
}
