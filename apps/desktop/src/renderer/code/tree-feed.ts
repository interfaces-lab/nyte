import type { FileTree, FileTreeBatchOperation, GitStatusEntry } from "@nyte-ai/ui/trees";
import type { WorkspaceFile, WorkspaceRepository } from "@nyte-ai/sdk/server";
import type { DragHold } from "../editing/tree-drop.ts";
import { treeStatus } from "./git-pierre.ts";

interface TreeFilesEvent {
  readonly snapshot: boolean;
  /** A snapshot of only the rows to draw first, before the whole listing. */
  readonly preview?: boolean;
  readonly files: readonly string[];
  readonly ignored: readonly string[];
  readonly removed: readonly string[];
}

interface TreeStatusEvent {
  readonly repository?: WorkspaceRepository;
  readonly files: readonly WorkspaceFile[];
}

export interface TreeFeed {
  files(event: TreeFilesEvent): void;
  status(event: TreeStatusEvent): void;
  expanded(path: string, expanded: boolean): void;
  /** Reads the ignored folder that holds `path` again, since the server follows none of what is in one. */
  changed(path: string): void;
  /** Draws the rows again, since the tree doesn't see a change in what their decorations say. */
  redecorate(): void;
  dispose(): void;
}

export function createTreeFeed(
  model: FileTree,
  folder: string,
  options: {
    readonly keepOpen?: (paths: readonly string[], whole: boolean) => readonly string[];
    readonly drag?: DragHold;
    readonly list?: (directory: string, signal: AbortSignal) => Promise<readonly string[]>;
  } = {},
): TreeFeed {
  const ignored = new Set<string>();
  const loaded = new Set<string>();
  const refreshes = new Map<string, AbortController>();
  const statuses = new Map<string, GitStatusEntry["status"]>();

  const shown = (path: string): GitStatusEntry | undefined => {
    const status =
      statuses.get(path) ?? (ignored.has(path) || loaded.has(path) ? "ignored" : undefined);

    return status === undefined ? undefined : { path, status };
  };

  const redraw = (paths: Iterable<string>): void => {
    const set: GitStatusEntry[] = [];
    const remove: string[] = [];

    for (const path of paths) {
      const entry = shown(path);

      if (entry === undefined) remove.push(path);
      else set.push(entry);
    }

    model.applyGitStatusPatch({ set, remove });
  };

  const lazy = (path: string): boolean =>
    path.endsWith("/") && (ignored.has(path) || loaded.has(path));

  const children = async (directory: string, signal: AbortSignal) => {
    if (options.list === undefined) return { paths: [] };
    const paths = await options.list(directory, signal);

    signal.throwIfAborted();

    for (const path of paths) loaded.add(path);
    redraw(paths);

    return { paths, unloadedDirectories: paths.filter((path) => path.endsWith("/")) };
  };

  const loading =
    options.list === undefined
      ? undefined
      : model.loadOnExpand(async (directory, { signal }) => {
          const page = await children(directory, signal);
          const missing = (path: string): boolean => model.getItem(path) === null;

          // WARNING: Pierre refuses a page that names a row a drop already put in the folder.
          return {
            paths: page.paths.filter(missing),
            unloadedDirectories: page.unloadedDirectories?.filter(missing),
          };
        });

  const reread = (path: string): void => {
    if (options.list === undefined || !lazy(path)) return;
    if (model.getItem(path) === null || model.getDirectoryLoadState(path) !== "loaded") return;

    refreshes.get(path)?.abort();
    const stop = new AbortController();

    refreshes.set(path, stop);
    void children(path, stop.signal)
      .then((page) => {
        if (!lazy(path) || model.getItem(path) === null) return;
        if (model.getDirectoryLoadState(path) !== "loaded") return;
        model.replaceChildren(path, page);
        const gone = [...loaded].filter((item) => model.getItem(item) === null);

        for (const item of gone) loaded.delete(item);
        redraw(gone);
      })
      .catch(() => undefined)
      .finally(() => {
        if (refreshes.get(path) === stop) refreshes.delete(path);
      });
  };

  let waiting: TreeFilesEvent[] = [];

  const apply = (event: TreeFilesEvent): void => {
    if (event.snapshot) {
      ignored.clear();
      loaded.clear();

      for (const path of event.ignored) ignored.add(path);
      const paths = [...event.files, ...event.ignored];

      model.resetPaths(paths, {
        unloadedDirectories: event.ignored.filter((path) => path.endsWith("/")),
        ...(options.keepOpen === undefined
          ? {}
          : { initialExpandedPaths: options.keepOpen(paths, event.preview !== true) }),
      });
      model.setGitStatus(
        [...new Set([...statuses.keys(), ...ignored])].flatMap((path) => shown(path) ?? []),
      );

      return;
    }

    const unignored = event.files.filter(
      (path) => path.endsWith("/") && ignored.has(path) && model.getItem(path) !== null,
    );
    const reopen = unignored.filter((path) => {
      const item = model.getItem(path);

      return item !== null && "isExpanded" in item && item.isExpanded();
    });
    const relisted = (path: string): boolean => unignored.some((dir) => path.startsWith(dir));

    const operations: FileTreeBatchOperation[] = [
      ...[...event.removed.filter((path) => model.getItem(path) !== null), ...unignored]
        .toSorted((left, right) => right.length - left.length)
        .map((path) => ({ type: "remove" as const, path, recursive: true })),
      ...[...event.files, ...event.ignored]
        .filter((path) => model.getItem(path) === null || relisted(path))
        .map((path) => ({ type: "add" as const, path })),
    ];

    if (operations.length > 0) model.batch(operations);

    for (const path of event.ignored) {
      ignored.add(path);
      if (path.endsWith("/")) {
        model.replaceChildren(path, { paths: [] });
        model.markDirectoryUnloaded(path);
      }
    }

    for (const path of [...event.files, ...event.removed]) ignored.delete(path);
    const gone = [...loaded].filter((path) => relisted(path) || model.getItem(path) === null);

    for (const path of gone) loaded.delete(path);

    for (const path of reopen) {
      const item = model.getItem(path);

      if (item !== null && "expand" in item) item.expand();
    }
    redraw([...event.files, ...event.ignored, ...event.removed, ...gone]);
  };

  const flush = (): void => {
    const run = waiting;

    waiting = [];

    for (const event of run) apply(event);
  };

  return {
    files(event) {
      if (options.drag?.held !== true) {
        apply(event);

        return;
      }

      options.drag.afterDrag(flush);
      waiting = event.snapshot ? [event] : [...waiting, event];
    },

    expanded(path, expanded) {
      if (expanded) reread(path);
    },

    changed(path) {
      let slash = path.replace(/\/+$/u, "").lastIndexOf("/");

      while (slash > 0 && model.getItem(path.slice(0, slash + 1)) === null) {
        slash = path.lastIndexOf("/", slash - 1);
      }
      if (slash > 0) reread(path.slice(0, slash + 1));
    },

    redecorate: () => model.setLabels(),

    dispose() {
      loading?.dispose();
      for (const stop of refreshes.values()) stop.abort();
      refreshes.clear();
    },

    status(event) {
      const root = event.repository?.root ?? folder;
      const prefix = folder.startsWith(`${root}/`) ? `${folder.slice(root.length + 1)}/` : "";
      const local = (path: string): readonly string[] =>
        path.startsWith(prefix) ? [path.slice(prefix.length)] : [];

      const changed = event.files.flatMap((file) => local(file.path));

      for (const path of statuses.keys()) changed.push(path);
      statuses.clear();

      for (const file of event.files) {
        for (const path of local(file.path)) statuses.set(path, treeStatus(file).status);
      }

      redraw(changed);
    },
  };
}
