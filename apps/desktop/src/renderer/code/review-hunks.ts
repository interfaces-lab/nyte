import type { Range } from "@nyte-ai/ui/diffs/edit";

/**
 * One run of an agent's change still waiting for review: base's lines `removed`, from `baseStart`,
 * that the file now holds as `added`, from `start`.
 */
export interface ReviewHunk {
  /** The 0-based line in base where the removed lines start. */
  readonly baseStart: number;
  /** The base lines the change took out, each with its line ending. */
  readonly removed: readonly string[];
  /** The 0-based line in the file where the added lines start. */
  readonly start: number;
  /** The lines the change put in, each with its line ending. */
  readonly added: readonly string[];
}

/** Where review moves next: another hunk in this file, or a file it opens at its first or last hunk. */
export type ReviewStep =
  | { readonly kind: "hunk"; readonly index: number }
  | { readonly kind: "file"; readonly path: string; readonly at: "first" | "last" };

const LCS_CELLS = 1_000_000;

/** The lines of `text`, each with the `\n` (or `\r\n`) that ends it. */
export function splitLines(text: string): readonly string[] {
  const lines: string[] = [];
  let from = 0;

  for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", from)) {
    lines.push(text.slice(from, at + 1));
    from = at + 1;
  }
  if (from < text.length) lines.push(text.slice(from));

  return lines;
}

function intern(a: readonly string[], b: readonly string[]): readonly [Int32Array, Int32Array] {
  const ids = new Map<string, number>();
  const encode = (lines: readonly string[]): Int32Array =>
    Int32Array.from(lines, (line) => {
      let id = ids.get(line);

      if (id === undefined) {
        id = ids.size;
        ids.set(line, id);
      }

      return id;
    });

  return [encode(a), encode(b)];
}

function uniqueAnchors(
  a: Int32Array,
  aLo: number,
  aHi: number,
  b: Int32Array,
  bLo: number,
  bHi: number,
): readonly (readonly [number, number])[] {
  const seen = new Map<number, [number, number]>();

  for (let index = aLo; index < aHi; index += 1) {
    const id = a[index] ?? -1;

    seen.set(id, seen.has(id) ? [-2, -2] : [index, -1]);
  }
  for (let index = bLo; index < bHi; index += 1) {
    const pair = seen.get(b[index] ?? -1);

    if (pair !== undefined && pair[0] >= 0) pair[1] = pair[1] === -1 ? index : -2;
  }

  const pairs: (readonly [number, number])[] = [];

  for (const pair of seen.values()) {
    if (pair[0] >= 0 && pair[1] >= 0) pairs.push(pair);
  }

  const tails: number[] = [];
  const previous = new Int32Array(pairs.length).fill(-1);

  for (let index = 0; index < pairs.length; index += 1) {
    const value = pairs[index]?.[1] ?? 0;
    let low = 0;
    let high = tails.length;

    while (low < high) {
      const middle = (low + high) >> 1;

      if ((pairs[tails[middle] ?? 0]?.[1] ?? 0) < value) low = middle + 1;
      else high = middle;
    }
    if (low > 0) previous[index] = tails[low - 1] ?? -1;
    tails[low] = index;
  }

  const chain: (readonly [number, number])[] = [];

  for (let at = tails.at(-1) ?? -1; at !== -1; at = previous[at] ?? -1) {
    const pair = pairs[at];

    if (pair !== undefined) chain.push(pair);
  }

  return chain.reverse();
}

function commonSubsequence(
  a: Int32Array,
  aLo: number,
  aHi: number,
  b: Int32Array,
  bLo: number,
  bHi: number,
  emit: (aAt: number, bAt: number) => void,
): void {
  const rows = aHi - aLo;
  const columns = bHi - bLo;
  const width = columns + 1;
  const table = new Uint16Array((rows + 1) * width);

  for (let row = rows - 1; row >= 0; row -= 1) {
    for (let column = columns - 1; column >= 0; column -= 1) {
      table[row * width + column] =
        a[aLo + row] === b[bLo + column]
          ? (table[(row + 1) * width + column + 1] ?? 0) + 1
          : Math.max(table[(row + 1) * width + column] ?? 0, table[row * width + column + 1] ?? 0);
    }
  }

  let row = 0;
  let column = 0;

  while (row < rows && column < columns) {
    if (a[aLo + row] === b[bLo + column]) {
      emit(aLo + row, bLo + column);
      row += 1;
      column += 1;
    } else if ((table[(row + 1) * width + column] ?? 0) >= (table[row * width + column + 1] ?? 0)) {
      row += 1;
    } else {
      column += 1;
    }
  }
}

function matchLines(a: Int32Array, b: Int32Array): readonly (readonly [number, number])[] {
  const out: (readonly [number, number])[] = [];

  const visit = (aStart: number, aEnd: number, bStart: number, bEnd: number): void => {
    let aLo = aStart;
    let aHi = aEnd;
    let bLo = bStart;
    let bHi = bEnd;

    while (aLo < aHi && bLo < bHi && a[aLo] === b[bLo]) {
      out.push([aLo, bLo]);
      aLo += 1;
      bLo += 1;
    }
    const tail: (readonly [number, number])[] = [];

    while (aHi > aLo && bHi > bLo && a[aHi - 1] === b[bHi - 1]) {
      aHi -= 1;
      bHi -= 1;
      tail.push([aHi, bHi]);
    }
    if (aLo < aHi && bLo < bHi) {
      const anchors = uniqueAnchors(a, aLo, aHi, b, bLo, bHi);

      if (anchors.length > 0) {
        let fromA = aLo;
        let fromB = bLo;

        for (const [aAt, bAt] of anchors) {
          visit(fromA, aAt, fromB, bAt);
          out.push([aAt, bAt]);
          fromA = aAt + 1;
          fromB = bAt + 1;
        }
        visit(fromA, aHi, fromB, bHi);
      } else if ((aHi - aLo) * (bHi - bLo) <= LCS_CELLS) {
        commonSubsequence(a, aLo, aHi, b, bLo, bHi, (aAt, bAt) => out.push([aAt, bAt]));
      }
    }
    for (const pair of tail.toReversed()) out.push(pair);
  };

  visit(0, a.length, 0, b.length);

  return out;
}

/** The runs of lines that differ between `base` and `current`, in order. */
export function diffHunks(base: string, current: string): readonly ReviewHunk[] {
  if (base === current) return [];
  const before = splitLines(base);
  const after = splitLines(current);
  const [a, b] = intern(before, after);
  const hunks: ReviewHunk[] = [];
  let nextA = 0;
  let nextB = 0;

  for (const [aAt, bAt] of [...matchLines(a, b), [before.length, after.length] as const]) {
    if (aAt > nextA || bAt > nextB) {
      hunks.push({
        baseStart: nextA,
        removed: before.slice(nextA, aAt),
        start: nextB,
        added: after.slice(nextB, bAt),
      });
    }
    nextA = aAt + 1;
    nextB = bAt + 1;
  }

  return hunks;
}

/**
 * What waits for review against `base`, hiding unsaved owner edits away from any agent change
 * on `saved` (which the server folds into base on save).
 */
export function pendingHunks(input: {
  readonly base: string | undefined;
  readonly current: string;
  readonly saved?: string | undefined;
}): readonly ReviewHunk[] {
  const base = input.base ?? "";
  const shown = diffHunks(base, input.current);

  if (input.saved === undefined || input.saved === input.current || shown.length === 0) {
    return shown;
  }
  const onDisk = diffHunks(base, input.saved);

  return shown.filter((hunk) =>
    onDisk.some(
      (agent) =>
        hunk.baseStart <= agent.baseStart + agent.removed.length &&
        agent.baseStart <= hunk.baseStart + hunk.removed.length,
    ),
  );
}

/** Base as it becomes when the owner keeps `hunk`. */
export function keptBase(base: string | undefined, hunk: ReviewHunk): string {
  const lines = [...splitLines(base ?? "")];

  lines.splice(hunk.baseStart, hunk.removed.length, ...hunk.added);

  return lines.join("");
}

/** The edit that puts base's lines back in place of `hunk`'s, in the editor's line coordinates. */
export function undoEdit(
  current: string,
  hunk: ReviewHunk,
): { readonly range: Range; readonly text: string } {
  const lines = splitLines(current);
  const through = hunk.start + hunk.added.length;
  const last = lines.length - 1;
  const end =
    through <= last || current.endsWith("\n") || lines.length === 0
      ? { line: through, character: 0 }
      : { line: last, character: lines[last]?.length ?? 0 };

  return {
    range: { start: { line: hunk.start, character: 0 }, end },
    text: hunk.removed.join(""),
  };
}

/** Whether two hunks make the same change to the same place in base. */
export function sameHunk(left: ReviewHunk, right: ReviewHunk): boolean {
  return (
    left.baseStart === right.baseStart &&
    left.removed.length === right.removed.length &&
    left.added.length === right.added.length &&
    left.removed.every((line, index) => right.removed[index] === line) &&
    left.added.every((line, index) => right.added[index] === line)
  );
}

/** The hunk a caret on `line` (from 0) sits in, or -1 when none. */
export function hunkAtLine(hunks: readonly ReviewHunk[], line: number): number {
  return hunks.findIndex((hunk) =>
    hunk.added.length === 0
      ? line === hunk.start
      : line >= hunk.start && line < hunk.start + hunk.added.length,
  );
}

/** Where Next (`direction` 1) or Previous (-1) goes from `line` in `path`. */
export function stepReview(input: {
  readonly files: readonly string[];
  readonly path: string | null;
  readonly hunks: readonly ReviewHunk[] | undefined;
  readonly line: number | undefined;
  readonly direction: 1 | -1;
}): ReviewStep | null {
  const { files, path, hunks, direction } = input;
  const line = input.line ?? (direction === 1 ? -1 : Number.POSITIVE_INFINITY);
  const at: "first" | "last" = direction === 1 ? "first" : "last";

  if (path !== null && hunks !== undefined && hunks.length > 0) {
    const current = hunkAtLine(hunks, line);
    const index =
      direction === 1
        ? current >= 0
          ? current + 1
          : hunks.findIndex((hunk) => hunk.start > line)
        : current >= 0
          ? current - 1
          : hunks.findLastIndex((hunk) => hunk.start < line);

    if (index >= 0 && index < hunks.length) return { kind: "hunk", index };
  }

  if (path !== null && files.includes(path) && hunks === undefined) {
    return { kind: "file", path, at };
  }

  const others = files.filter((file) => file !== path);

  if (others.length === 0) {
    if (path === null || !files.includes(path) || hunks === undefined || hunks.length === 0) {
      return null;
    }

    return { kind: "hunk", index: direction === 1 ? 0 : hunks.length - 1 };
  }

  const after =
    path === null
      ? undefined
      : direction === 1
        ? others.find((file) => file > path)
        : others.findLast((file) => file < path);
  const next = after ?? (direction === 1 ? others[0] : others.at(-1));

  return next === undefined ? null : { kind: "file", path: next, at };
}
