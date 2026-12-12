import type { FileTree, FileTreeBatchOperation, GitStatusEntry } from "@nyte-ai/ui/trees";
import type { Events } from "@nyte-ai/sdk/server";
import { treeStatus } from "../diff/git-pierre.ts";

export interface TreeFeed {
  files(event: Events<"files.watch">): void;
  status(event: Events<"git.watch">): void;
}

export function createTreeFeed(
  model: FileTree,
  folder: string,
  options: {
    readonly keepOpen?: (paths: readonly string[]) => readonly string[];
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

  return {
    files(event) {
      if (event.snapshot === true) {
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
          .sort((left, right) => right.length - left.length)
          .map((path) => ({ type: "remove" as const, path })),
        ...[...event.files, ...event.ignored]
          .filter((path) => model.getItem(path) === null)
          .map((path) => ({ type: "add" as const, path })),
      ];

      if (operations.length > 0) model.batch(operations);

      for (const path of event.ignored) ignored.add(path);

      for (const path of [...event.files, ...event.removed]) ignored.delete(path);
      redraw([...event.files, ...event.ignored, ...event.removed]);
    },

    status(event) {
      const root = event.repository?.root ?? folder;
      const inside = folder.startsWith(`${root}/`) ? `${folder.slice(root.length + 1)}/` : "";
      const local = (path: string): readonly string[] =>
        path.startsWith(inside) ? [path.slice(inside.length)] : [];

      const changed = event.files.flatMap((file) => local(file.path));

      if (event.snapshot === true) {
        for (const path of statuses.keys()) changed.push(path);
        statuses.clear();
      }

      for (const path of event.removed.flatMap(local)) {
        statuses.delete(path);
        changed.push(path);
      }

      for (const file of event.files) {
        for (const path of local(file.path)) statuses.set(path, treeStatus(file).status);
      }

      redraw(changed);
    },
  };
}
