import type { Editor, EditorSelection } from "@nyte-ai/ui/diffs/edit";
import type { CodeViewHandle } from "@nyte-ai/ui/diffs/react";
import { TAB_COLUMNS, visualColumn } from "../editor/indentation.ts";
import { lineText } from "../editor/line-text.ts";
import type { CursorLocation } from "./status-bar.tsx";

let suppressMarkerPopoverSheet: CSSStyleSheet | undefined;

/** Hides Pierre's own marker popover, which the editor replaces with its hover card. */
export function markerPopoverSuppressionSheet(): CSSStyleSheet {
  if (suppressMarkerPopoverSheet === undefined) {
    suppressMarkerPopoverSheet = new CSSStyleSheet();
    suppressMarkerPopoverSheet.replaceSync("[data-marker-popover] { display: none !important; }");
  }

  return suppressMarkerPopoverSheet;
}

/** Adds `sheet` to the shadow root of `host`, once. */
export function adoptSheet(host: HTMLElement, sheet: CSSStyleSheet): void {
  const root = host.shadowRoot;

  if (root === null || root.adoptedStyleSheets.includes(sheet)) return;
  root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
}

/** The 1-based line and visual column of the primary selection's head. */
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

/**
 * Focuses the editor where its caret is, or on `defaultLine` when it has none, without scrolling. Returns false
 * while the editor isn't attached to its file yet.
 */
export function focusEditorWithoutScroll(
  editor: Editor | undefined,
  viewer: CodeViewHandle<undefined, undefined> | null,
  defaultLine?: number,
): boolean {
  viewer?.getInstance()?.getContainerElement()?.focus({ preventScroll: true });

  if (editor === undefined || editor.getFile() === undefined) return false;

  if ((editor.getViewState().selections ?? []).length === 0) {
    const doc = editor.getEditState()?.document;
    const requested = Math.max(1, defaultLine ?? 1) - 1;
    const line =
      doc === undefined ? requested : Math.min(Math.max(0, doc.lineCount - 1), requested);
    const start = { line, character: 0 };

    editor.setViewState({ selections: [{ start, end: start, direction: 0 }] });
  }
  editor.focus({ preventScroll: true });

  return true;
}
