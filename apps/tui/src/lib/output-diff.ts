import { formatPatch, OMIT_HEADERS, structuredPatch } from "diff";
import type { StructuredPatch } from "diff";

export interface ChangedLinePair {
  readonly removed: string;
  readonly added: string;
  readonly row: number;
}

/** One hunk of an edit's diff. */
export interface DiffSection {
  /** The hunk as a unified patch without file headers. */
  readonly patch: string;
  /** How many lines the hunk draws. */
  readonly rows: number;
  /** The removed line and the added line that replaces it, when the hunk changes exactly one line. */
  readonly pair: ChangedLinePair | undefined;
}

export interface OutputDiff {
  readonly path: string;
  readonly sections: readonly DiffSection[];
  readonly numbered: boolean;
  readonly added: number;
  readonly removed: number;
}

function changedLinePair(lines: readonly string[]): ChangedLinePair | undefined {
  const rows = lines.filter((line) => !line.startsWith("\\"));
  const removed = rows.flatMap((line, row) => (line.startsWith("-") ? [row] : []));
  const added = rows.flatMap((line, row) => (line.startsWith("+") ? [row] : []));
  const row = removed[0];

  if (row === undefined || removed.length !== 1 || added.length !== 1 || added[0] !== row + 1) {
    return undefined;
  }

  return {
    removed: (rows[row] ?? "").slice(1),
    added: (rows[row + 1] ?? "").slice(1),
    row,
  };
}

function patchSections(file: StructuredPatch): readonly DiffSection[] {
  return file.hunks.map((hunk) => ({
    patch: formatPatch({ ...file, hunks: [hunk] }, OMIT_HEADERS),
    rows: hunk.lines.filter((line) => !line.startsWith("\\")).length,
    pair: changedLinePair(hunk.lines),
  }));
}

/**
 * Diffs a file's text before and after an edit, with three lines of context around each change.
 * A file that was empty before is drawn with line numbers.
 */
export function editDiff(path: string, before: string, after: string): OutputDiff {
  const file = structuredPatch(path, path, before, after, undefined, undefined, { context: 3 });
  let added = 0;
  let removed = 0;

  for (const hunk of file.hunks) {
    for (const line of hunk.lines) {
      if (line.startsWith("+")) added += 1;
      else if (line.startsWith("-")) removed += 1;
    }
  }

  return {
    path,
    sections: patchSections(file),
    numbered: before === "",
    added,
    removed,
  };
}
