import type { Connection } from "@nyte-ai/sdk/connect";
import type { WorkspaceSide } from "@nyte-ai/sdk/server";
import { diffLineCount, lineDiffHunks } from "@nyte-ai/sdk/view";
import type { FileStatus } from "@nyte-ai/sdk/view";
import type { FileChange } from "./diff-lines.ts";

/**
 * One edit's change to `path`, from the blobs `git.blob` reads for each side. A side that is
 * binary or was cut short leaves the diff out and says why.
 */
export async function loadEditFile({
  connection,
  folder,
  path,
  old,
  new: next,
}: {
  connection: Connection;
  folder: string;
  /** From the repository's root. */
  path: string;
  old: string | undefined;
  new: string | undefined;
}): Promise<FileChange> {
  const read = async (id: string | undefined): Promise<WorkspaceSide | undefined> =>
    id === undefined ? undefined : (await connection.call("git.blob", { folder, id })).blob;
  const [before, after] = await Promise.all([read(old), read(next)]);
  const status: FileStatus =
    old === undefined ? "added" : next === undefined ? "deleted" : "modified";
  const unshown =
    before?.binary === true || after?.binary === true
      ? "Binary file"
      : before?.truncated === true || after?.truncated === true
        ? "Too large to show"
        : undefined;
  const hunks =
    unshown === undefined ? lineDiffHunks(before?.text ?? "", after?.text ?? "") : undefined;
  const lines = (hunks ?? []).flatMap((hunk) => hunk.lines);

  return {
    key: `${old ?? ""}\u0000${next ?? ""}`,
    path,
    status,
    added: lines.filter((line) => line.kind === "add").length,
    removed: lines.filter((line) => line.kind === "remove").length,
    detail: unshown ?? (hunks === undefined ? "Too large to show" : undefined),
    hunks: hunks ?? [],
    lineCount: diffLineCount(hunks ?? []),
    revert: undefined,
  };
}
