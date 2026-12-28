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
  /** The whole listing is there and holds nothing, folders and ignored files included. */
  readonly empty: boolean;
  /** The folder holds more files than the server lists. */
  readonly truncated: boolean;
  readonly files: readonly string[];
  readonly repository: WorkspaceRepository | null;
  readonly changes: readonly WorkspaceFile[];
  readonly git: GitReading;
  readonly failure: string | null;
}

export interface GitReading {
  /** The repository has been read, so an empty list of changes means a clean tree. */
  readonly read: boolean;
  /** Why the repository can't be read now. What was read last still shows. */
  readonly failure: string | null;
  /** Changed files of the repository that are outside the open folder. */
  readonly outside: readonly WorkspaceFile[];
  readonly cursor: string;
  /** Changed files the server left out of its list. */
  readonly unlisted: number;
  readonly unlistedStaged: number;
  /** The branch has no upstream, and there is a remote to push it to. */
  readonly unpublished: boolean;
}

export interface WorkspaceFeed {
  readonly expansion: ExpansionMemory;
  readonly subscribe: (listener: () => void) => () => void;
  readonly get: () => WorkspaceSnapshot;
  /** Whether the server may not read a folder it lists, whose path ends in a slash. */
  readonly unreadable: (path: string) => boolean;
  readonly attachTree: (feed: TreeFeed) => () => void;
  readonly start: () => () => void;
  readonly listFolder: (directory: string, signal: AbortSignal) => Promise<readonly string[]>;
}

const FILES_RETRY_MS = 2000;

const GIT_RETRY_MS = 5000;

const UNREAD: GitReading = {
  read: false,
  cursor: "",
  failure: null,
  outside: [],
  unlisted: 0,
  unlistedStaged: 0,
  unpublished: false,
};

export function createWorkspaceFeed(connection: Connection, folder: string): WorkspaceFeed {
  const expansion = createExpansionMemory(folder);
  const listeners = new Set<() => void>();
  const trees = new Set<TreeFeed>();
  const listedPaths = new Set<string>();
  const ignoredPaths = new Set<string>();
  const changeMap = new Map<string, WorkspaceFile>();
  let listed = false;
  let partial = false;
  let preview: Result<"files.list"> | undefined;
  let watched = false;
  let repository: WorkspaceRepository | null = null;
  let failure: string | null = null;
  let files: readonly string[] = [];
  let sortedChanges: readonly WorkspaceFile[] = [];
  let changesDirty = false;
  let warmed = false;
  let git = UNREAD;
  let remotesFor: string | undefined;
  let truncated = false;
  let unreadable: ReadonlySet<string> = new Set();

  let snapshot: WorkspaceSnapshot = {
    listed,
    loading: true,
    empty: false,
    truncated,
    files,
    repository: null,
    changes: sortedChanges,
    git,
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
      loading: (!listed || partial) && failure === null,
      empty: listed && listedPaths.size === 0 && ignoredPaths.size === 0,
      truncated,
      files,
      repository,
      changes: sortedChanges,
      git,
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
    partial = event.partial === true;
    truncated = event.truncated === true;
    const closed = new Set(event.unreadable);
    const redecorated = closed.symmetricDifference(unreadable).size > 0;

    unreadable = closed;
    preview = undefined;

    for (const tree of trees) {
      tree.files({ snapshot: first, files: added, ignored: hidden, removed });
      if (redecorated) tree.redecorate();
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

    let filesRetry: ReturnType<typeof setTimeout> | undefined;

    const followFiles = async (): Promise<void> => {
      try {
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
            requestIdleCallback(() =>
              preloadWorkspace(connection, folder, files, controller.signal),
            );
          }
        }
      } catch (cause) {
        if (controller.signal.aborted) return;
        const reason = errorMessage(cause);

        if (reason !== failure) {
          failure = reason;
          emit();
        }
        filesRetry = setTimeout(() => void followFiles(), FILES_RETRY_MS);
      }
    };

    void followFiles();

    const readRemotes = async (branch: string): Promise<void> => {
      if (remotesFor === branch) return;
      remotesFor = branch;
      const { remotes } = await connection.call(
        "git.refs",
        { folder },
        { signal: controller.signal },
      );

      if (remotesFor !== branch) return;
      git = { ...git, unpublished: remotes.length > 0 };
      emit();
    };

    const takeGit = (event: Events<"git.watch">): void => {
      watched = true;
      repository = event.repository ?? null;
      changeMap.clear();
      changesDirty = true;
      const outside: WorkspaceFile[] = [];

      for (const file of event.files) {
        const local = toLocalPath(file.path, folder, repository);

        if (local === null) outside.push(file);
        else changeMap.set(local, { ...file, path: local });
      }

      const { branch, head, upstream } = repository ?? {};
      const local = branch !== undefined && head !== undefined && upstream === undefined;

      if (!local) remotesFor = undefined;
      git = {
        read: true,
        cursor: event.cursor,
        failure: null,
        outside,
        unlisted: event.more ?? 0,
        unlistedStaged: event.more_staged ?? 0,
        unpublished: local && remotesFor === branch && git.unpublished,
      };

      for (const tree of trees) tree.status(event);
      emit();

      if (local) {
        void readRemotes(branch).catch(() => {
          remotesFor = undefined;
        });
      }
    };

    let retry: ReturnType<typeof setTimeout> | undefined;

    const followGit = async (): Promise<void> => {
      try {
        for await (const event of connection.watch(
          "git.watch",
          { folder },
          { signal: controller.signal },
        )) {
          takeGit(event);
        }
      } catch (cause) {
        if (controller.signal.aborted) return;
        git = { ...git, failure: errorMessage(cause) };
        emit();
        retry = setTimeout(() => void followGit(), GIT_RETRY_MS);
      }
    };

    void followGit();

    return () => {
      clearTimeout(filesRetry);
      clearTimeout(retry);
      controller.abort();
    };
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
    unreadable: (path) => unreadable.has(path),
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
