import type { Connection } from "@nyte-ai/sdk/connect";
import type { WorkspaceFile, WorkspaceRepository } from "@nyte-ai/sdk/server";
import type { TreeFeed } from "./tree-feed.ts";
import { preloadWorkspace } from "./app-commands.ts";
import { errorMessage } from "./format.ts";
import { toLocalPath, toRepoPath } from "./git.ts";

export interface WorkspaceSnapshot {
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
}

export function createWorkspaceFeed(connection: Connection, folder: string): WorkspaceFeed {
  const listeners = new Set<() => void>();
  const trees = new Set<TreeFeed>();
  const fileSet = new Set<string>();
  const ignoredSet = new Set<string>();
  const changeMap = new Map<string, WorkspaceFile>();
  let listed = false;
  let watched = false;
  let repository: WorkspaceRepository | null = null;
  let failure: string | null = null;
  let sortedFiles: readonly string[] = [];
  let sortedChanges: readonly WorkspaceFile[] = [];
  let filesDirty = false;
  let changesDirty = false;
  let warmed = false;

  let snapshot: WorkspaceSnapshot = {
    files: sortedFiles,
    repository: null,
    changes: sortedChanges,
    failure: null,
  };

  const emit = (): void => {
    if (filesDirty) {
      sortedFiles = [...fileSet].filter((path) => !path.endsWith("/"));
      filesDirty = false;
    }

    if (changesDirty) {
      sortedChanges = [...changeMap.values()].toSorted((left, right) =>
        left.path.localeCompare(right.path),
      );
      changesDirty = false;
    }

    snapshot = {
      files: sortedFiles,
      repository,
      changes: sortedChanges,
      failure,
    };

    for (const listener of listeners) listener();
  };

  const start = (): (() => void) => {
    const controller = new AbortController();

    const reportFailure = (cause: unknown): void => {
      if (controller.signal.aborted) return;
      failure = errorMessage(cause);
      emit();
    };

    let reading = false;
    let again = false;

    const take = (files: readonly string[], ignored: readonly string[]): boolean => {
      const nextFiles = new Set(files);
      const nextIgnored = new Set(ignored);

      for (const path of nextIgnored) nextFiles.delete(path);

      const removed = [...fileSet, ...ignoredSet].filter(
        (path) => !nextFiles.has(path) && !nextIgnored.has(path),
      );
      const added = [...nextFiles].filter((path) => !fileSet.has(path));
      const hidden = [...nextIgnored].filter((path) => !ignoredSet.has(path));
      const first = !listed;

      listed = true;
      if (!first && removed.length === 0 && added.length === 0 && hidden.length === 0) return false;
      fileSet.clear();
      ignoredSet.clear();

      for (const path of nextFiles) fileSet.add(path);

      for (const path of nextIgnored) ignoredSet.add(path);
      filesDirty = true;

      for (const tree of trees) {
        tree.files(
          first
            ? { snapshot: true, files: [...fileSet], ignored: [...ignoredSet], removed: [] }
            : { snapshot: false, files: added, ignored: hidden, removed },
        );
      }

      return true;
    };

    const read = (): void => {
      if (reading) {
        again = true;

        return;
      }
      reading = true;
      connection
        .call("files.list", { folder }, { signal: controller.signal })
        .then((listing) => {
          if (controller.signal.aborted) return;
          const failed = failure !== null;

          failure = null;
          if (take(listing.files, listing.ignored) || failed) emit();
          if (!warmed && sortedFiles.length > 0) {
            warmed = true;
            requestIdleCallback(() =>
              preloadWorkspace(connection, folder, sortedFiles, controller.signal),
            );
          }
        }, reportFailure)
        .finally(() => {
          reading = false;
          if (!again || controller.signal.aborted) return;
          again = false;
          read();
        });
    };

    void (async () => {
      let first = true;

      for await (const event of connection.watch(
        "files.watch",
        { folder },
        { signal: controller.signal },
      )) {
        if (first || event.folders.length > 0) read();
        first = false;
      }
    })().catch(reportFailure);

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
        feed.files({ snapshot: true, files: [...fileSet], ignored: [...ignoredSet], removed: [] });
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
  };
}
