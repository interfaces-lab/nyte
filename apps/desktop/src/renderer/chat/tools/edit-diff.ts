import type { FileContents, FileDiffMetadata } from "@nyte-ai/ui/diffs";
import type { WorkspaceSide } from "@nyte-ai/sdk/server";
import type { ToolPart } from "@nyte-ai/sdk/view";

interface EditPatch {
  readonly path: string;
  readonly old: string | undefined;
  readonly new: string | undefined;
  readonly added: number;
  readonly removed: number;
  readonly created: boolean;
  readonly deleted: boolean;
  readonly kept: boolean;
}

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
    deleted: edit.status === "deleted",
    kept:
      (edit.status === "added" || edit.old !== undefined) &&
      (edit.status === "deleted" || edit.new !== undefined),
  };
}

export type ReadBlob = (blob: string) => Promise<WorkspaceSide>;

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

  const { parseDiffFromFile } = await import("@nyte-ai/ui/diffs");

  return parseDiffFromFile(before ?? null, after ?? null);
}
