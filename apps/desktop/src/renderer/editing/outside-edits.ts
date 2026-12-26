import { parseDiffFromFile } from "@nyte-ai/ui/diffs";
import type { Editor, TextEdit } from "@nyte-ai/ui/diffs/edit";
import { withLineBreak } from "./line-breaks.ts";

/** A part of a text by its offsets, and what comes in its place. */
export interface Span {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

/**
 * Pierre remaps a caret inside an edit to its end, so edits as small as the change keep every caret outside them
 * where it was.
 */
export function replaceContents(
  editor: Pick<Editor, "getFile" | "getText" | "applyEdits">,
  contents: string,
): void {
  if (editor.getFile() === undefined) return;
  const previous = withLineBreak(editor.getText(), "\n");
  const next = withLineBreak(contents, "\n");

  if (previous === next) return;
  editor.applyEdits([...lineEdits(previous, next)]);
}

export function joinAdjacent(spans: readonly Span[]): readonly Span[] {
  const joined: Span[] = [];

  for (const span of spans) {
    const last = joined.at(-1);

    if (last?.end !== span.start) joined.push(span);
    else {
      joined[joined.length - 1] = {
        start: last.start,
        end: span.end,
        text: last.text + span.text,
      };
    }
  }

  return joined;
}

/** The runs of whole lines that differ. Both texts end in "\n", and lines end nowhere else. */
export function lineSpans(previous: string, next: string): readonly Span[] {
  const diff = parseDiffFromFile({ name: "a", contents: previous }, { name: "a", contents: next });
  const starts = [0];

  for (const line of diff.deletionLines) starts.push((starts.at(-1) ?? 0) + line.length);

  const spans = diff.hunks.flatMap((hunk) =>
    hunk.hunkContent.flatMap((content) => {
      if (content.type === "context") return [];
      const from = Math.max(content.deletionLineIndex, 0);

      return [
        {
          start: starts[from] ?? previous.length,
          end: starts[from + content.deletions] ?? previous.length,
          text: diff.additionLines
            .slice(content.additionLineIndex, content.additionLineIndex + content.additions)
            .join(""),
        },
      ];
    }),
  );

  return joinAdjacent(spans);
}

function withoutLastBreak(previous: string, { start, end, text }: Span): Span {
  if (end <= previous.length) return { start, end, text };
  if (text !== "" && start < end) return { start, end: end - 1, text: text.slice(0, -1) };
  if (text !== "") return { start: start - 1, end: end - 1, text: `\n${text.slice(0, -1)}` };
  if (previous[start - 2] !== "\r") return { start: Math.max(start - 1, 0), end: end - 1, text };
  // WARNING: no position is between the two halves of "\r\n", so the line before is written anew.
  const line = previous.lastIndexOf("\n", start - 2) + 1;

  return { start: line, end: end - 1, text: previous.slice(line, start - 1) };
}

/** The edits that turn `previous` into `next`, in positions on lines that end at "\n" alone. */
export function lineEdits(previous: string, next: string): readonly TextEdit[] {
  let line = 0;
  let lineStart = 0;

  const position = (offset: number): { line: number; character: number } => {
    for (;;) {
      const end = previous.indexOf("\n", lineStart);

      if (end < 0 || end >= offset) return { line, character: offset - lineStart };
      line += 1;
      lineStart = end + 1;
    }
  };

  return lineSpans(`${previous}\n`, `${next}\n`).map((each) => {
    const { start, end, text } = withoutLastBreak(previous, each);

    return { range: { start: position(start), end: position(end) }, newText: text };
  });
}
