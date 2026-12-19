import type { WorkspaceEdit as DocumentEdit, WorkspacePosition } from "@nyte-ai/sdk/server";
import type { Editor, TextEdit } from "@nyte-ai/ui/diffs/edit";
import { replaceContents } from "../editor/outside-edits.ts";

function before(a: WorkspacePosition, b: WorkspacePosition): number {
  return a.line - b.line || a.character - b.character;
}

/**
 * The edits of one change another client made, such as a rename `language.apply` carried out, as edits the editor
 * can apply at once, so one undo takes the whole change back. The server applies a change's edits one after
 * another, so they apply at once only when each lies wholly before the one ahead of it, which is how language
 * edits and the editors' own changes are ordered. Returns undefined when they don't, or when one replaces the whole
 * text.
 */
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

/** Applies the edits of one change another client made to the editor, at once when they can be, one by one if not. */
export function applyRemoteEdits(editor: Editor<"file">, edits: readonly DocumentEdit[]): void {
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
