import type { Connection } from "@nyte-ai/sdk/connect";
import type { Events, WorkspaceFile, WorkspaceRepository } from "@nyte-ai/sdk/server";
import type { TreeFeed } from "../editor/tree-feed.ts";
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
  let lastFilesEvent: Events<"files.watch"> | null = null;
  let lastGitEvent: Events<"git.watch"> | null = null;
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
      sortedFiles = [...fileSet]
        .filter((path) => !path.endsWith("/"))
        .toSorted((left, right) => left.localeCompare(right));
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

    void (async () => {
      for await (const event of connection.watch(
        "files.watch",
        { folder },
        { signal: controller.signal },
      )) {
        failure = null;
        lastFilesEvent = event;

        if (event.snapshot === true) {
          fileSet.clear();
          ignoredSet.clear();
          filesDirty = true;
        } else {
          for (const path of event.removed) {
            if (fileSet.delete(path)) filesDirty = true;
            ignoredSet.delete(path);
          }
        }
        for (const path of event.files) {
          if (!fileSet.has(path)) {
            fileSet.add(path);
            filesDirty = true;
          }
          ignoredSet.delete(path);
        }
        for (const path of event.ignored) {
          ignoredSet.add(path);
          if (fileSet.delete(path)) filesDirty = true;
        }

        for (const tree of trees) tree.files(event);
        emit();
        if (!warmed && sortedFiles.length > 0) {
          warmed = true;
          preloadWorkspace(connection, folder, sortedFiles, controller.signal);
        }
      }
    })().catch(reportFailure);

    void (async () => {
      for await (const event of connection.watch(
        "git.watch",
        { folder },
        { signal: controller.signal },
      )) {
        lastGitEvent = event;
        repository = event.repository ?? null;

        if (event.snapshot === true) {
          changeMap.clear();
          changesDirty = true;
        }
        for (const removed of event.removed) {
          const local = toLocalPath(removed, folder, repository);

          if (local !== null && changeMap.delete(local)) changesDirty = true;
        }
        for (const file of event.files) {
          const local = toLocalPath(file.path, folder, repository);

          if (local !== null) {
            changeMap.set(local, { ...file, path: local });
            changesDirty = true;
          }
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
      if (lastFilesEvent !== null) {
        feed.files({
          ...lastFilesEvent,
          snapshot: true,
          files: [...fileSet],
          ignored: [...ignoredSet],
          removed: [],
        });
      }
      if (lastGitEvent !== null) {
        feed.status({
          cursor: lastGitEvent.cursor,
          snapshot: true,
          ...(repository === null ? {} : { repository }),
          files: [...changeMap.values()].map((file) => ({
            ...file,
            path: toRepoPath(file.path, folder, repository),
          })),
          removed: [],
        });
      }

      return () => {
        trees.delete(feed);
      };
    },
    start,
  };
}
