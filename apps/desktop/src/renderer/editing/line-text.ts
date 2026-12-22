import type { Editor } from "@nyte-ai/ui/diffs/edit";

export function lineText(
  editor: Pick<Editor, "getEditState"> | undefined,
  line: number,
): string | undefined {
  const document = editor?.getEditState()?.document;

  if (document === undefined || line < 0 || line >= document.lineCount) return undefined;

  return document.getLineText(line);
}
