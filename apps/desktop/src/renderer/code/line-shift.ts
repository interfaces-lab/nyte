import type { EditorChange } from "@nyte-ai/ui/diffs/edit";

export type LineChange = Pick<EditorChange, "range" | "text">;

/**
 * Where a line, counted from 1, is after an edit. Undefined when the edit took it away, or put
 * other text in its place across lines. An edit inside the line leaves it where it is.
 */
export function shiftLine(line: number, changes: readonly LineChange[]): number | undefined {
  let shifted = line;

  for (const { range, text } of changes) {
    const start = range.start.line + 1;
    const end = range.end.line + 1;

    if (line < start || (line === start && range.start.character > 0)) continue;
    if (line < end) return undefined;
    if (line === end && start !== end && range.end.character > 0) return undefined;
    shifted += text.split("\n").length - 1 - (end - start);
  }

  return shifted;
}

/** Where a line is after edits that came one after another. */
export function shiftThrough(
  line: number,
  edits: readonly (readonly LineChange[])[] = [],
): number | undefined {
  let now: number | undefined = line;

  for (const changes of edits) now = now === undefined ? undefined : shiftLine(now, changes);

  return now;
}
