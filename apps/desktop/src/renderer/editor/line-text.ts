import type { Editor } from "@nyte-ai/ui/diffs/edit";

/** The text of one line without its line break, or undefined before the editor attaches or past the end. */
export function lineText(
  editor: Pick<Editor, "getEditState"> | undefined,
  line: number,
): string | undefined {
  const document = editor?.getEditState()?.document;

  if (document === undefined || line < 0 || line >= document.lineCount) return undefined;

  return document.getLineText(line);
}
