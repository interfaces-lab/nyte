import { parseDiffFromFile, parsePatchFiles } from "@nyte-ai/ui/diffs";
import type { FileDiffMetadata } from "@nyte-ai/ui/diffs";
import type { GitStatusEntry } from "@nyte-ai/ui/trees";
import type { Result, WorkspaceChanged, WorkspaceFile } from "@nyte-ai/sdk/server";

export function patchDiffs(change: WorkspaceChanged, lineage: string): readonly FileDiffMetadata[] {
  if (change.patch === undefined) return [];

  return parsePatchFiles(change.patch, {
    cacheKeyPrefix: `${lineage}\u0000${change.id}`,
    throwOnError: true,
  }).flatMap((parsed) => parsed.files);
}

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

export function treeStatus(file: WorkspaceFile): GitStatusEntry {
  return { path: file.path, status: TREE_STATUSES[file.status] ?? "modified" };
}
