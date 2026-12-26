import type { Editor, EditorSelection } from "@nyte-ai/ui/diffs/edit";
import type { CodeViewHandle } from "@nyte-ai/ui/diffs/react";
import { TAB_COLUMNS, visualColumn } from "../editing/indentation.ts";
import { lineText } from "../editing/line-text.ts";
import type { CursorLocation } from "./status-bar.tsx";

export function cursorFromSelections(
  selections: readonly EditorSelection[] | undefined,
  editor: Pick<Editor, "getEditState"> | undefined,
): CursorLocation | null {
  const primary = selections?.at(-1);

  if (primary === undefined) return null;
  const head = primary.direction === -1 ? primary.start : primary.end;
  const text = lineText(editor, head.line);
  const column =
    text === undefined ? head.character + 1 : visualColumn(text, head.character, TAB_COLUMNS) + 1;

  return { line: head.line + 1, column };
}

/** A place in a file's text, counted from 1. With `length` it is that much text of the line. */
export interface TextPlace {
  readonly line: number;
  readonly column?: number;
  readonly length?: number;
}

/** The place to put the caret for `line`: `asked` when that is what it was opened at. */
export function placeOn(line = 1, asked?: TextPlace): TextPlace {
  return asked?.line === line ? asked : { line };
}

export function placeSelection(
  doc: { readonly lineCount: number; getLineLength(line: number): number } | undefined,
  place: TextPlace,
): EditorSelection {
  const asked = Math.max(1, place.line) - 1;
  const line = doc === undefined ? asked : Math.min(Math.max(0, doc.lineCount - 1), asked);
  const end = doc?.getLineLength(line) ?? 0;
  const from = Math.max(0, Math.min(end, (place.column ?? 1) - 1));
  const to = Math.min(end, from + (place.length ?? 0));

  return {
    start: { line, character: from },
    end: { line, character: to },
    direction: to > from ? 1 : 0,
  };
}

export function focusEditorWithoutScroll(
  editor: Editor | undefined,
  viewer: CodeViewHandle<undefined, undefined> | null,
  place: TextPlace = { line: 1 },
): boolean {
  viewer?.getInstance()?.getContainerElement()?.focus({ preventScroll: true });

  if (editor === undefined || editor.getFile() === undefined) return false;

  if ((editor.getViewState().selections ?? []).length === 0) {
    editor.setViewState({
      selections: [placeSelection(editor.getEditState()?.document, place)],
    });
  }
  editor.focus({ preventScroll: true });

  return true;
}
