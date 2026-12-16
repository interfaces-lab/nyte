import type { FileTree, FileTreeBatchOperation, GitStatusEntry } from "@nyte-ai/ui/trees";
import type { WorkspaceFile, WorkspaceRepository } from "@nyte-ai/sdk/server";
import type { DragHold } from "../editor/tree-drop.ts";
import { treeStatus } from "./git-pierre.ts";

/** A folder's listing: the whole of it when `snapshot`, else what changed since the event before. */
export interface TreeFilesEvent {
  readonly snapshot: boolean;
  readonly files: readonly string[];
  readonly ignored: readonly string[];
  readonly removed: readonly string[];
}

/** The repository's dirty files, whole on every event, by path from the repository's root. */
export interface TreeStatusEvent {
  readonly repository?: WorkspaceRepository;
  readonly files: readonly WorkspaceFile[];
}

export interface TreeFeed {
  files(event: TreeFilesEvent): void;
  status(event: TreeStatusEvent): void;
}

export function createTreeFeed(
  model: FileTree,
  folder: string,
  options: {
    readonly keepOpen?: (paths: readonly string[]) => readonly string[];
    /** While it holds, listings wait: a change to the tree's paths would end the drag. */
    readonly drag?: DragHold;
  } = {},
): TreeFeed {
  const ignored = new Set<string>();
  const statuses = new Map<string, GitStatusEntry["status"]>();

  const shown = (path: string): GitStatusEntry | undefined => {
    const status = statuses.get(path) ?? (ignored.has(path) ? "ignored" : undefined);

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

  let waiting: TreeFilesEvent[] = [];

  const apply = (event: TreeFilesEvent): void => {
    if (event.snapshot) {
      ignored.clear();

      for (const path of event.ignored) ignored.add(path);
      const paths = [...event.files, ...event.ignored];

      if (options.keepOpen === undefined) model.resetPaths(paths);
      else model.resetPaths(paths, { initialExpandedPaths: options.keepOpen(paths) });
      model.setGitStatus(
        [...new Set([...statuses.keys(), ...ignored])].flatMap((path) => shown(path) ?? []),
      );

      return;
    }

    const operations: FileTreeBatchOperation[] = [
      ...event.removed
        .filter((path) => model.getItem(path) !== null)
        .toSorted((left, right) => right.length - left.length)
        .map((path) => ({ type: "remove" as const, path })),
      ...[...event.files, ...event.ignored]
        .filter((path) => model.getItem(path) === null)
        .map((path) => ({ type: "add" as const, path })),
    ];

    if (operations.length > 0) model.batch(operations);

    for (const path of event.ignored) ignored.add(path);

    for (const path of [...event.files, ...event.removed]) ignored.delete(path);
    redraw([...event.files, ...event.ignored, ...event.removed]);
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

    status(event) {
      const root = event.repository?.root ?? folder;
      const inside = folder.startsWith(`${root}/`) ? `${folder.slice(root.length + 1)}/` : "";
      const local = (path: string): readonly string[] =>
        path.startsWith(inside) ? [path.slice(inside.length)] : [];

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
