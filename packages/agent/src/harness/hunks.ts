import { num, strings } from "../read.ts";
import type { Json } from "../read.ts";

const NO_NEWLINE = "\\";
const HUNK = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/u;

/** The hunks of a unified diff of one file. */
export function readHunks(diff: string): Json[] {
  const hunks: { newStart: number; newLines: number; lines: string[] }[] = [];

  for (const line of diff.replace(/\n$/u, "").split("\n")) {
    const header = HUNK.exec(line);

    if (header !== null) {
      hunks.push({ newStart: Number(header[1]), newLines: Number(header[2] ?? 1), lines: [] });
    } else {
      hunks.at(-1)?.lines.push(line === "" ? " " : line);
    }
  }

  return hunks;
}

/** What a file held before the hunks, or undefined when it no longer holds what they wrote. */
export function undoHunks(after: string, hunks: readonly Json[]): string | undefined {
  const lines = after === "" ? [] : (after.match(/[^\n]*\n|[^\n]+$/gu) ?? []);
  const before: string[] = [];
  let at = 0;

  for (const hunk of hunks) {
    const added = num(hunk["newLines"]) ?? 0;
    const start = (num(hunk["newStart"]) ?? 1) - (added === 0 ? 0 : 1);

    if (start > at) before.push(...lines.slice(at, start));
    at = Math.max(at, added === 0 && lines.length === 0 ? 0 : start);
    const changes = strings(hunk["lines"]);

    for (const [index, change] of changes.entries()) {
      const kind = change[0];

      if (kind === NO_NEWLINE) continue;
      const line = `${change.slice(1)}${changes[index + 1]?.[0] === NO_NEWLINE ? "" : "\n"}`;

      if (kind !== "-") {
        if (lines[at] !== line) return undefined;
        at += 1;
      }
      if (kind !== "+") before.push(line);
    }
  }

  return [...before, ...lines.slice(at)].join("");
}
