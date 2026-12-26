import type { WorkspaceEdit as DocumentEdit, WorkspacePosition } from "@nyte-ai/sdk/server";
import type { EditorChange } from "@nyte-ai/ui/diffs/edit";
import { firstLineBreak, withLineBreak } from "./line-breaks.ts";
import type { LineBreak } from "./line-breaks.ts";
import { joinAdjacent } from "./outside-edits.ts";

function serverPosition(text: string, offset: number): WorkspacePosition {
  let line = 0;
  let start = 0;

  for (;;) {
    const end = text.indexOf("\n", start);

    if (end < 0 || end >= offset) return { line, character: offset - start };
    line += 1;
    start = end + 1;
  }
}

/**
 * Makes the editor's changes in a text whose line breaks differ from the editor's, which has one kind
 * for all. Every line keeps its own, and a new line gets that of the line it was typed in.
 */
export function keepLineBreaks(
  text: string,
  changes: readonly EditorChange[],
  lineBreak: LineBreak,
): { readonly text: string; readonly edits: readonly DocumentEdit[] } {
  const breaks = [...text.matchAll(/\r\n|\r|\n/gu)].map(({ index, 0: found }) => ({
    index,
    end: index + found.length,
    kind: firstLineBreak(found) ?? lineBreak,
  }));
  const offset = ({ line, character }: WorkspacePosition): number =>
    (breaks[line - 1]?.end ?? 0) + character;
  const spans = joinAdjacent(
    changes
      .toSorted((one, two) => one.start - two.start || one.end - two.end)
      .map(({ range: { start, end }, text: typed }) => ({
        start: offset(start),
        end: offset(end),
        text: typed,
      })),
  );
  const edits: DocumentEdit[] = [];
  let next = text;

  for (const span of spans.toReversed()) {
    const { end } = span;
    let { start } = span;
    const following = breaks.findIndex((each) => each.index >= start);
    const own = breaks[following] ?? breaks.at(-1);
    let typed = withLineBreak(span.text, own?.kind ?? lineBreak);

    // WARNING: a lone CR that comes to stand before an LF would make one line break of the two.
    if (typed.endsWith("\r") && next[end] === "\n") typed = `${typed.slice(0, -1)}\n`;
    if (next[start - 1] === "\r" && `${typed}${next.slice(end, end + 1)}`.startsWith("\n")) {
      start -= 1;
      typed = `\n${typed}`;
    }
    edits.push({
      range: { start: serverPosition(next, start), end: serverPosition(next, end) },
      text: typed,
    });
    next = next.slice(0, start) + typed + next.slice(end);
  }

  return { text: next, edits };
}
