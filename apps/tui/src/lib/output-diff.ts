import { formatPatch, OMIT_HEADERS, structuredPatch } from "diff";
import type { StructuredPatch } from "diff";

export interface ChangedLinePair {
  readonly removed: string;
  readonly added: string;
  readonly row: number;
}

export interface DiffSection {
  readonly patch: string;
  readonly omittedBefore: number;
  readonly rows: number;
  readonly pair: ChangedLinePair | undefined;
}

export interface OutputDiff {
  readonly path: string;
  readonly sections: readonly DiffSection[];
  /** The hunks' line numbers are the file's: true for a new file, false when only the replaced text was known. */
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
  let previousEnd = 1;

  return file.hunks.map((hunk) => {
    const omittedBefore = Math.max(0, hunk.newStart - previousEnd);
    previousEnd = hunk.newStart + hunk.newLines;

    return {
      patch: formatPatch({ ...file, hunks: [hunk] }, OMIT_HEADERS),
      omittedBefore,
      rows: hunk.lines.filter((line) => !line.startsWith("\\")).length,
      pair: changedLinePair(hunk.lines),
    };
  });
}

/**
 * The change an edit call asked for, from the text it replaced and the text it put in its place.
 * Without the file around them the hunks can't say where in the file they are.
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
    sections: patchSections(file).map((section) => ({ ...section, omittedBefore: 0 })),
    numbered: before === "",
    added,
    removed,
  };
}
