import type { FileTree, FileTreeBatchOperation, GitStatusEntry } from "@nyte-ai/ui/trees";
import type { Events } from "@nyte-ai/sdk/server";
import { treeStatus } from "../diff/git-pierre.ts";

/** Draws a folder in a tree from the server's two watches of it. */
export interface TreeFeed {
  /** Applies one `files.watch` event: the paths, and which of them are dimmed as ignored. */
  files(event: Events<"files.watch">): void;
  /** Applies one `git.watch` event: the status of each path under the folder. */
  status(event: Events<"git.watch">): void;
}

/**
 * Feeds a tree its paths from `files.watch` and its statuses from `git.watch`. The tree holds one
 * status per path, so a file's git status wins over ignored. git names paths from the
 * repository's root and the tree from `folder`, the one both watches were given, which may be a
 * folder inside the repository.
 */
export function createTreeFeed(model: FileTree, folder: string): TreeFeed {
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
        model.resetPaths([...event.files, ...event.ignored]);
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
