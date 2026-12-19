import { parseDiffFromFile } from "@nyte-ai/ui/diffs";
import type { FileContents, FileDiffMetadata } from "@nyte-ai/ui/diffs";
import type { WorkspaceSide } from "@nyte-ai/sdk/server";
import type { ToolPart } from "@nyte-ai/sdk/view";

interface EditPatch {
  readonly path: string;
  /** The blobs `git.blob` reads the file from before and after the edit; absent when not kept. */
  readonly old: string | undefined;
  readonly new: string | undefined;
  readonly added: number;
  readonly removed: number;
  readonly created: boolean;
  /** The sides the diff needs were kept: the old one unless created, the new one unless deleted. */
  readonly kept: boolean;
}

/** The first file a finished edit call changed, or undefined while it runs, when it failed, or when it changed nothing. */
export function editDiff(call: ToolPart): EditPatch | undefined {
  if (call.phase !== "ok") return undefined;
  const [edit] = call.edits;

  if (edit === undefined) return undefined;

  return {
    path: edit.path,
    old: edit.old,
    new: edit.new,
    added: edit.added,
    removed: edit.removed,
    created: edit.status === "added",
    kept:
      (edit.status === "added" || edit.old !== undefined) &&
      (edit.status === "deleted" || edit.new !== undefined),
  };
}

export type ReadBlob = (blob: string) => Promise<WorkspaceSide>;

/** The edit's diff from its two blobs, or undefined when a side is binary or too large to show. */
export async function readEditDiff(
  edit: Pick<EditPatch, "path" | "old" | "new">,
  readBlob: ReadBlob,
): Promise<FileDiffMetadata | undefined> {
  const read = async (blob: string | undefined) =>
    blob === undefined ? null : { blob, side: await readBlob(blob) };
  const sides = await Promise.all([read(edit.old), read(edit.new)]);

  if (sides.some((read) => read?.side.binary === true || read?.side.truncated === true)) {
    return undefined;
  }
  const [before, after] = sides.map(
    (read): FileContents | null =>
      read && { name: edit.path, contents: read.side.text ?? "", cacheKey: `blob:${read.blob}` },
  );

  return parseDiffFromFile(before ?? null, after ?? null);
}
