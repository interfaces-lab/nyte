import type { Editor } from "@nyte-ai/ui/diffs/edit";
import { lineText } from "../editing/line-text.ts";
import { caretFromSelection, identifierAtPosition } from "./hover-doc.tsx";
import type { LspPosition, LspRange } from "./lsp.ts";

/** Where the editor's caret and words are, and the screen rectangles the popups open at. */
export function createAnchors(input: {
  readonly editor: () => Editor<"file"> | undefined;
  readonly container?: () => HTMLElement | null;
}) {
  const rangeRect = (range: LspRange): DOMRect | undefined => input.editor()?.getRangeRect(range);
  const pointRect = (position: LspPosition): DOMRect | undefined =>
    rangeRect({ start: position, end: position });
  const fallbackRect = (): DOMRect => {
    const box = input.container?.()?.getBoundingClientRect();
    return box === undefined
      ? new DOMRect(48, 48, 1, 18)
      : new DOMRect(box.left + 24, box.top + 24, 1, 18);
  };
  const anchorForPosition = (position: LspPosition, explicitAnchor?: DOMRect) => {
    const word = identifierAtPosition(lineText(input.editor(), position.line) ?? "", position);
    return {
      word,
      place:
        explicitAnchor ??
        (word === undefined ? undefined : rangeRect(word.range)) ??
        pointRect(position) ??
        fallbackRect(),
    };
  };
  const currentCaret = (): LspPosition | undefined =>
    caretFromSelection(input.editor()?.getViewState().selections?.at(-1));
  const caretRect = (): DOMRect => {
    const caret = currentCaret();
    return (caret === undefined ? undefined : pointRect(caret)) ?? fallbackRect();
  };
  const caretInfo = (): { readonly position: LspPosition; readonly line: string } | undefined => {
    const editor = input.editor();
    const selections = editor?.getViewState().selections;
    const only = selections?.length === 1 ? selections[0] : undefined;
    if (
      editor === undefined ||
      only === undefined ||
      only.start.line !== only.end.line ||
      only.start.character !== only.end.character
    ) {
      return undefined;
    }
    const line = lineText(editor, only.end.line);
    return line === undefined ? undefined : { position: only.end, line };
  };

  return {
    rangeRect,
    pointRect,
    fallbackRect,
    anchorForPosition,
    currentCaret,
    caretRect,
    caretInfo,
  };
}
