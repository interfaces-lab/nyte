import type { WorkspaceEdit as DocumentEdit, WorkspacePosition } from "@nyte-ai/sdk/server";
import type { Editor, TextEdit } from "@nyte-ai/ui/diffs/edit";
import { lineEdits, replaceContents } from "./outside-edits.ts";

function before(a: WorkspacePosition, b: WorkspacePosition): number {
  return a.line - b.line || a.character - b.character;
}

export function simultaneousEdits(edits: readonly DocumentEdit[]): readonly TextEdit[] | undefined {
  const batch: TextEdit[] = [];

  for (const edit of edits) {
    if (edit.range === undefined) return undefined;
    const ahead = batch.at(-1)?.range;

    if (
      ahead !== undefined &&
      (before(edit.range.start, ahead.start) >= 0 || before(edit.range.end, ahead.start) > 0)
    ) {
      return undefined;
    }
    batch.push({ range: edit.range, newText: edit.text });
  }

  return batch;
}

/**
 * Applies edits made elsewhere. One that spans lines, as a formatter's does, is applied as the lines it
 * changes, so that a caret on a line it leaves as it was stays there.
 */
export function applyRemoteEdits(
  editor: Pick<Editor, "getFile" | "getText" | "applyEdits">,
  edits: readonly DocumentEdit[],
): void {
  if (edits.some(({ range }) => range !== undefined && range.start.line !== range.end.line)) {
    replaceContents(editor, editedText(editor.getText(), edits));
    return;
  }
  const batch = simultaneousEdits(edits);

  if (batch !== undefined) {
    editor.applyEdits([...batch]);
    return;
  }
  for (const edit of edits) {
    if (edit.range === undefined) replaceContents(editor, edit.text);
    else editor.applyEdits([{ range: edit.range, newText: edit.text }]);
  }
}

function place(
  lines: readonly string[],
  { line: index, character }: WorkspacePosition,
): { readonly line: number; readonly character: number } | undefined {
  const line = lines[index];

  if (line === undefined || character < 0) return undefined;
  const length = index < lines.length - 1 && line.endsWith("\r") ? line.length - 1 : line.length;
  const at = Math.min(character, length);
  const split = at > 0 && (line.codePointAt(at - 1) ?? 0) > 0xff_ff;

  return { line: index, character: split ? at + 1 : at };
}

/**
 * The text that a server has after `edits`, as splice in server/workspace/documents.go makes it: its
 * lines end at "\n" alone, and it refuses a place on a line that isn't there.
 */
export function editedText(text: string, edits: readonly DocumentEdit[]): string {
  let lines: readonly string[] = text.split("\n");

  for (const { range, text: newText } of edits) {
    if (range === undefined) {
      lines = newText.split("\n");
      continue;
    }
    const start = place(lines, range.start);
    const end = place(lines, range.end);

    if (start === undefined || end === undefined || before(end, start) < 0) {
      throw new RangeError(
        `The text has no span from line ${String(range.start.line)} to line ${String(range.end.line)}`,
      );
    }
    const head = lines[start.line]?.slice(0, start.character) ?? "";
    const tail = lines[end.line]?.slice(end.character) ?? "";

    lines = [
      ...lines.slice(0, start.line),
      ...`${head}${newText}${tail}`.split("\n"),
      ...lines.slice(end.line + 1),
    ];
  }

  return lines.join("\n");
}

/** The edits that turn `from` into `to`, last first, so that each range holds. */
export function documentEdits(from: string, to: string): DocumentEdit[] {
  return lineEdits(from, to)
    .toReversed()
    .map((edit) => ({ range: edit.range, text: edit.newText }));
}
