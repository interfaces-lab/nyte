import type { SelectedLineRange } from "@nyte-ai/ui/diffs";

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)/u;

/** A file's patch split as git wrote it: the lines before its first hunk, and each hunk from its @@ line through the newline that ends its last line. */
export function patchHunks(patch: string): {
  readonly header: string;
  readonly hunks: readonly string[];
} {
  const hunks: string[] = [];
  let header = "";

  for (const line of patch.split(/(?<=\n)/u)) {
    if (line.startsWith("@@ ")) hunks.push(line);
    else if (hunks.length === 0) header += line;
    else hunks[hunks.length - 1] += line;
  }

  return { header, hunks };
}

/** The lines a hunk covers in the file after it, or before it when it only removes lines, and what git names after its @@. */
export function hunkPlace(text: string): { readonly lines: string; readonly context: string } {
  const [, oldStart = "0", oldCount = "1", newStart = "0", newCount = "1", context = ""] =
    HUNK_HEADER.exec(text) ?? [];
  const [start, count] =
    newCount === "0" ? [Number(oldStart), Number(oldCount)] : [Number(newStart), Number(newCount)];

  return {
    lines:
      count === 1 ? `Line ${String(start)}` : `Lines ${String(start)}–${String(start + count - 1)}`,
    context: context.trim(),
  };
}

/** The added and removed lines a selection in a hunk's diff covers, each by its place in the hunk's text, where the @@ line is 0. */
export function selectedLines(text: string, range: SelectedLineRange): readonly number[] {
  const [, oldStart = "0", , newStart = "0"] = HUNK_HEADER.exec(text) ?? [];
  let old = Number(oldStart);
  let now = Number(newStart);
  const rows = text
    .split(/(?<=\n)/u)
    .slice(1)
    .map((row, at) => {
      const kind = row.charAt(0);
      const place = { at: at + 1, kind, old: kind === "+" ? 0 : old, new: kind === "-" ? 0 : now };

      if (kind === " " || kind === "-") old += 1;
      if (kind === " " || kind === "+") now += 1;

      return place;
    });
  const find = (side: SelectedLineRange["side"], line: number): number =>
    rows.findIndex(
      (row) => (side === "deletions" ? row.old : row.new) === line && row.kind !== "\\",
    );
  const first = find(range.side, range.start);
  const last = find(range.endSide ?? range.side, range.end);

  if (first < 0 || last < 0) return [];

  return rows
    .slice(Math.min(first, last), Math.max(first, last) + 1)
    .filter((row) => row.kind === "+" || row.kind === "-")
    .map((row) => row.at);
}
