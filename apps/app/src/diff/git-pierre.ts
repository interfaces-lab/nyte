import { parseDiffFromFile, parsePatchFiles } from "@nyte-ai/ui/diffs";
import type { FileDiffMetadata } from "@nyte-ai/ui/diffs";
import type { GitStatusEntry } from "@nyte-ai/ui/trees";
import type { Result, WorkspaceChanged, WorkspaceFile } from "@nyte-ai/sdk/server";

/**
 * Parses the patch of one change from `git.patches` into the diffs Pierre draws.
 *
 * Most changes are one diff. A file that changed its type, such as a file that became a link, is
 * two: the old one deleted and the new one added. A change without a patch has none: one that is
 * too large, or a conflicted file, which is drawn from `git.file` instead.
 *
 * `lineage` names the comparison. With the change's `id` it keys Pierre's caches.
 */
export function patchDiffs(change: WorkspaceChanged, lineage: string): readonly FileDiffMetadata[] {
  if (change.patch === undefined) return [];

  return parsePatchFiles(change.patch, {
    cacheKeyPrefix: `${lineage}\u0000${change.id}`,
    throwOnError: true,
  }).flatMap((parsed) => parsed.files);
}

/** Builds a full diff from both sides of a file as `git.file` answered. A side that is absent, or binary, is empty. */
export function fileDiff(
  change: Pick<WorkspaceChanged, "path" | "from" | "id">,
  sides: Result<"git.file">,
  lineage: string,
): FileDiffMetadata {
  const key = `${lineage}\u0000${change.id}`;

  return parseDiffFromFile(
    {
      name: change.from ?? change.path,
      contents: sides.old?.text ?? "",
      cacheKey: `${key}\u0000old`,
    },
    { name: change.path, contents: sides.new?.text ?? "", cacheKey: `${key}\u0000new` },
    undefined,
    true,
  );
}

const TREE_STATUSES: Readonly<Record<string, GitStatusEntry["status"]>> = {
  added: "added",
  deleted: "deleted",
  modified: "modified",
  renamed: "renamed",
  untracked: "untracked",
};

/**
 * The status a tree row shows for a file. The tree has no word for a conflict, or for a status a
 * newer server may send, so those read modified.
 */
export function treeStatus(file: WorkspaceFile): GitStatusEntry {
  return { path: file.path, status: TREE_STATUSES[file.status] ?? "modified" };
}
