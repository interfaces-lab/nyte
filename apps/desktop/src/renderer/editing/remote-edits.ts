import type { WorkspaceEdit as DocumentEdit, WorkspacePosition } from "@nyte-ai/sdk/server";
import { TextDocument } from "@nyte-ai/ui/diffs/edit";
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

export function applyRemoteEdits(
  editor: Pick<Editor, "getFile" | "getText" | "applyEdits">,
  edits: readonly DocumentEdit[],
): void {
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

export function editedText(text: string, edits: readonly DocumentEdit[]): string {
  let document = new TextDocument("", text);

  for (const { range, text: newText } of edits) {
    if (range === undefined) document = new TextDocument("", newText);
    else document.applyEdits([{ range, newText }]);
  }

  return document.getText();
}

/** The edits that turn `from` into `to`, last first, so that each range holds. */
export function documentEdits(from: string, to: string): DocumentEdit[] {
  return lineEdits(from, to)
    .toReversed()
    .map((edit) => ({ range: edit.range, text: edit.newText }));
}

/** Joins two edits of `base`, line by line. Where both changed the same lines, `mine` stays. */
export function mergeText(base: string, mine: string, theirs: string): string {
  const ours = lineEdits(base, mine);
  const others = lineEdits(base, theirs).filter(
    ({ range: { start, end } }) =>
      !ours.some(
        ({ range }) =>
          before(start, range.start) === 0 ||
          (before(start, range.end) < 0 && before(range.start, end) < 0),
      ),
  );
  const document = new TextDocument("", base);

  document.applyEdits([...ours, ...others]);

  return document.getText();
}
