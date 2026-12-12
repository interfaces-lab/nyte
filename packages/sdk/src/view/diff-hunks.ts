/** One line of a hunk: kept on both sides, added on the new side, or removed from the old. */
export interface HunkLine {
  readonly kind: "context" | "add" | "remove";
  readonly text: string;
}

/** One hunk of a unified diff: where it sits on each side, the text after its `@@` header, and its lines. */
export interface Hunk {
  readonly oldStart: number;
  readonly oldLines: number;
  readonly newStart: number;
  readonly newLines: number;
  readonly header: string | undefined;
  readonly lines: readonly HunkLine[];
}

/** A diff line as a list draws it: a hunk header, or a line numbered on the side it belongs to. */
export type DiffLine =
  | { readonly kind: "hunk"; readonly text: string }
  | {
      readonly kind: "context" | "added" | "removed";
      readonly number: number;
      readonly text: string;
    };

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/u;

const CONTEXT_LINES = 3;

/** The most lines an edit may change before {@linkcode lineDiffHunks} gives up on it. */
export const LINE_DIFF_EDITS = 1000;

/** The hunks of one file's unified diff, as `git.patches` sends it; the file headers are skipped. */
export function readHunks(patch: string): readonly Hunk[] {
  const lines = patch.split("\n");

  if (lines.at(-1) === "") lines.pop();
  const hunks: Hunk[] = [];
  let index = 0;

  while (index < lines.length) {
    const header = HUNK_HEADER.exec(lines[index] ?? "");

    if (header === null) {
      index += 1;
      continue;
    }

    const oldLines = header[2] === undefined ? 1 : Number(header[2]);
    const newLines = header[4] === undefined ? 1 : Number(header[4]);
    const body: HunkLine[] = [];
    let oldSeen = 0;
    let newSeen = 0;
    index += 1;

    while (index < lines.length) {
      const line = lines[index] ?? "";

      if (line.startsWith("\\")) {
        index += 1;
        continue;
      }

      if (oldSeen >= oldLines && newSeen >= newLines) break;
      const mark = line[0];

      if (mark === "+") {
        body.push({ kind: "add", text: line.slice(1) });
        newSeen += 1;
      } else if (mark === "-") {
        body.push({ kind: "remove", text: line.slice(1) });
        oldSeen += 1;
      } else if (mark === " " || line === "") {
        body.push({ kind: "context", text: line.slice(1) });
        oldSeen += 1;
        newSeen += 1;
      } else break;
      index += 1;
    }

    const text = header[5] ?? "";

    hunks.push({
      oldStart: Number(header[1]),
      oldLines,
      newStart: Number(header[3]),
      newLines,
      header: text === "" ? undefined : text,
      lines: body,
    });
  }

  return hunks;
}

/** How many lines {@linkcode diffLines} makes of `hunks`, their headers included. */
export function diffLineCount(hunks: readonly Hunk[]): number {
  return hunks.reduce((count, hunk) => count + hunk.lines.length + 1, 0);
}

/** The diff's first `limit` lines, numbered on the new side and, for removals, the old side. */
export function diffLines(hunks: readonly Hunk[], limit: number): DiffLine[] {
  const lines: DiffLine[] = [];

  for (const hunk of hunks) {
    if (lines.length >= limit) break;
    let oldLine = hunk.oldStart;
    let newLine = hunk.newStart;
    const header = hunk.header === undefined ? "" : ` ${hunk.header}`;

    lines.push({
      kind: "hunk",
      text: `@@ -${String(hunk.oldStart)},${String(hunk.oldLines)} +${String(hunk.newStart)},${String(hunk.newLines)} @@${header}`,
    });

    for (const line of hunk.lines) {
      if (lines.length >= limit) break;

      if (line.kind === "add") {
        lines.push({ kind: "added", number: newLine, text: line.text });
        newLine += 1;
      } else if (line.kind === "remove") {
        lines.push({ kind: "removed", number: oldLine, text: line.text });
        oldLine += 1;
      } else {
        lines.push({ kind: "context", number: newLine, text: line.text });
        oldLine += 1;
        newLine += 1;
      }
    }
  }

  return lines;
}

function textLines(text: string): readonly string[] {
  if (text === "") return [];
  const lines = text.split("\n");

  if (lines.at(-1) === "") lines.pop();

  return lines;
}

interface Step {
  readonly kind: HunkLine["kind"];
  readonly text: string;
  readonly old: number;
  readonly new: number;
}

function editSteps(before: readonly string[], after: readonly string[]): Step[] | undefined {
  const n = before.length;
  const m = after.length;
  const max = Math.min(n + m, LINE_DIFF_EDITS);
  const offset = max + 1;
  const reach = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];
  let found = false;

  for (let d = 0; d <= max && !found; d += 1) {
    trace.push(reach.slice());

    for (let k = -d; k <= d; k += 2) {
      let x =
        k === -d || (k !== d && (reach[offset + k - 1] ?? 0) < (reach[offset + k + 1] ?? 0))
          ? (reach[offset + k + 1] ?? 0)
          : (reach[offset + k - 1] ?? 0) + 1;
      let y = x - k;

      while (x < n && y < m && before[x] === after[y]) {
        x += 1;
        y += 1;
      }

      reach[offset + k] = x;

      if (x >= n && y >= m) {
        found = true;
        break;
      }
    }
  }

  if (!found) return undefined;
  const steps: Step[] = [];
  let x = n;
  let y = m;

  for (let d = trace.length - 1; d >= 0; d -= 1) {
    const seen = trace[d] ?? reach;
    const k = x - y;
    const down = k === -d || (k !== d && (seen[offset + k - 1] ?? 0) < (seen[offset + k + 1] ?? 0));
    const fromX = d === 0 ? 0 : (seen[offset + (down ? k + 1 : k - 1)] ?? 0);
    const fromY = d === 0 ? 0 : fromX - (down ? k + 1 : k - 1);

    while (x > fromX && y > fromY) {
      x -= 1;
      y -= 1;
      steps.push({ kind: "context", text: before[x] ?? "", old: x, new: y });
    }

    if (d === 0) break;

    if (down) {
      y -= 1;
      steps.push({ kind: "add", text: after[y] ?? "", old: x, new: y });
    } else {
      x -= 1;
      steps.push({ kind: "remove", text: before[x] ?? "", old: x, new: y });
    }
  }

  return steps.reverse();
}

/**
 * The hunks that turn `before` into `after`, with three lines of context, as `git diff` would
 * print them. Undefined when the texts differ in more than `LINE_DIFF_EDITS` lines.
 */
export function lineDiffHunks(before: string, after: string): readonly Hunk[] | undefined {
  const steps = editSteps(textLines(before), textLines(after));

  if (steps === undefined) return undefined;
  const changed = steps.flatMap((step, index) => (step.kind === "context" ? [] : [index]));
  const hunks: Hunk[] = [];
  let at = 0;

  while (at < changed.length) {
    let last = at;

    while (
      last + 1 < changed.length &&
      (changed[last + 1] ?? 0) - (changed[last] ?? 0) <= 2 * CONTEXT_LINES + 1
    ) {
      last += 1;
    }

    const start = Math.max(0, (changed[at] ?? 0) - CONTEXT_LINES);
    const end = Math.min(steps.length, (changed[last] ?? 0) + CONTEXT_LINES + 1);
    const span = steps.slice(start, end);
    const first = span[0];
    const oldLines = span.filter((step) => step.kind !== "add").length;
    const newLines = span.filter((step) => step.kind !== "remove").length;

    hunks.push({
      oldStart: oldLines === 0 ? (first?.old ?? 0) : (first?.old ?? 0) + 1,
      oldLines,
      newStart: newLines === 0 ? (first?.new ?? 0) : (first?.new ?? 0) + 1,
      newLines,
      header: undefined,
      lines: span.map((step) => ({ kind: step.kind, text: step.text })),
    });
    at = last + 1;
  }

  return hunks;
}
