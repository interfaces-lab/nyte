import type { Editor, EditorSelection, Range } from "@nyte-ai/ui/diffs/edit";
import type { CodeViewHandle } from "@nyte-ai/ui/diffs/react";

export function selectedLines(
  selection: EditorSelection | undefined,
): { readonly start: number; readonly end: number } | undefined {
  if (selection === undefined) return undefined;
  const { start, end } = selection;

  if (start.line === end.line && start.character === end.character) return undefined;
  const last = end.character === 0 && end.line > start.line ? end.line - 1 : end.line;

  return { start: start.line + 1, end: last + 1 };
}

export function wholeLineSelection(
  text: string,
  lines: { readonly start: number; readonly end: number },
): Range & { readonly direction: "backward" } {
  const rows = text.split("\n");
  const last = rows.length - 1;
  const start = Math.min(Math.max(lines.start, 1), rows.length) - 1;
  const end = Math.min(Math.max(lines.end, lines.start), rows.length) - 1;

  return {
    start: { line: start, character: 0 },
    end:
      end < last
        ? { line: end + 1, character: 0 }
        : { line: last, character: rows[last]?.length ?? 0 },
    direction: "backward",
  };
}

/** Puts the selection in the editor and shows it: unmoved when its line is already in view, centred otherwise. */
export function revealSelection(
  viewer: Pick<CodeViewHandle<undefined, undefined>, "scrollTo">,
  editor: Pick<Editor, "focus" | "getRangeRect" | "setSelections">,
  input: {
    readonly path: string;
    readonly selection: Range & { readonly direction: "none" | "forward" | "backward" };
    readonly box: HTMLElement | null;
  },
): void {
  const head = input.selection.start;
  const caret = editor.getRangeRect({ start: head, end: head });
  const bounds = input.box?.getBoundingClientRect();

  const shown =
    caret !== undefined &&
    bounds !== undefined &&
    caret.top >= bounds.top &&
    caret.bottom <= bounds.bottom;

  editor.setSelections([input.selection]);
  editor.focus({ preventScroll: true });

  if (!shown) {
    viewer.scrollTo({ type: "line", id: input.path, lineNumber: head.line + 1, align: "center" });
  }
}
