import { readLineBreak, withLineBreak } from "./line-breaks.ts";
import type { LineBreak } from "./line-breaks.ts";
import { lineSpans } from "./outside-edits.ts";
import type { Span } from "./outside-edits.ts";

export interface MergedText {
  /** The text in which `mine` stays where both changed the same lines. */
  readonly mine: string;
  /** The text that has both versions of those lines, `mine` first. */
  readonly both: string;
  readonly clashes: boolean;
}

function splice(text: string, edits: readonly Span[], from = 0, to = text.length): string {
  let result = "";
  let at = from;

  for (const edit of edits.toSorted((one, two) => one.start - two.start || one.end - two.end)) {
    result += text.slice(at, edit.start) + edit.text;
    at = edit.end;
  }

  return result + text.slice(at, to);
}

const splitLines = (text: string): readonly string[] => text.match(/[^\n]*\n/gu) ?? [];

function containsInOrder(lines: readonly string[], all: readonly string[]): boolean {
  let found = 0;

  for (const line of all) if (line === lines[found]) found += 1;

  return found === lines.length;
}

// WARNING: of two edits of different lines only the end that they share tells the place of a line, and one that only takes out lines is not in one that puts others there.
function includesEdit(edit: Span, other: Span): boolean {
  if (other.start < edit.start || edit.end < other.end) return false;
  if (other.text === "") return edit.text === "";
  const sameStart = other.start === edit.start;
  const sameEnd = other.end === edit.end;

  if (sameStart && sameEnd) return containsInOrder(splitLines(other.text), splitLines(edit.text));

  return (sameStart && edit.text.startsWith(other.text)) || (sameEnd && endsWithLines(edit, other));
}

function endsWithLines({ text }: Span, other: Span): boolean {
  const before = text.length - other.text.length;

  return text.endsWith(other.text) && (before === 0 || text[before - 1] === "\n");
}

function includesEdits(edits: readonly Span[], others: readonly Span[]): boolean {
  return others.every((other) => edits.some((edit) => includesEdit(edit, other)));
}

function stacked(mine: string, theirs: string): string {
  const [ours, others] = [splitLines(mine), splitLines(theirs)];
  const shorter = Math.min(ours.length, others.length);
  let start = 0;
  let end = 0;

  while (start < shorter && ours[start] === others[start]) start += 1;
  while (end < shorter - start && ours.at(-1 - end) === others.at(-1 - end)) end += 1;

  return [...ours.slice(0, ours.length - end), ...others.slice(start)].join("");
}

function touching(ours: readonly Span[], others: readonly Span[]) {
  const all = [
    ...ours.map((edit) => ({ edit, own: true })),
    ...others.map((edit) => ({ edit, own: false })),
  ].toSorted((one, two) => one.edit.start - two.edit.start || one.edit.end - two.edit.end);
  const found: { start: number; end: number; ours: Span[]; others: Span[] }[] = [];

  for (const { edit, own } of all) {
    let group = found.at(-1);

    if (group === undefined || edit.start > group.end) {
      group = { start: edit.start, end: edit.end, ours: [], others: [] };
      found.push(group);
    }
    group.end = Math.max(group.end, edit.end);
    (own ? group.ours : group.others).push(edit);
  }

  return found;
}

function clash(one: Span, two: Span): boolean {
  if (one.start < two.end && two.start < one.end) return true;

  return one.start === two.start && one.text !== "" && two.text !== "";
}

function mergeLines(base: string, mine: string, theirs: string): MergedText {
  const kept: Span[] = [];
  const stackedEdits: Span[] = [];
  let clashes = false;

  for (const { start, end, ours, others } of touching(
    lineSpans(base, mine),
    lineSpans(base, theirs),
  )) {
    const [here, there] = [splice(base, ours, start, end), splice(base, others, start, end)];
    let settled: readonly Span[] | undefined;

    if (others.length === 0 || here === there) settled = ours;
    else if (ours.length === 0) settled = others;
    else if (includesEdits(ours, others)) settled = ours;
    else if (includesEdits(others, ours)) settled = others;

    if (settled !== undefined) {
      kept.push(...settled);
      stackedEdits.push(...settled);
      continue;
    }
    const added = new Set(
      ours.flatMap((edit) => splitLines(edit.text)).filter((line) => line.trim()),
    );
    const apart = others.filter((edit) => !ours.some((own) => clash(own, edit)));
    const twice = apart.some((edit) => splitLines(edit.text).some((line) => added.has(line)));

    kept.push(...ours, ...apart);
    if (apart.length === others.length && !twice) stackedEdits.push(...ours, ...apart);
    else {
      clashes = true;
      stackedEdits.push({ start, end, text: stacked(here, there) });
    }
  }

  return { mine: splice(base, kept), both: splice(base, stackedEdits), clashes };
}

function mergedLineBreak(base: string, mine: string, theirs: string): LineBreak | undefined {
  const [was, here, there] = [base, mine, theirs].map(readLineBreak);

  if (was === "mixed" || here === "mixed" || there === "mixed") return undefined;

  return (there === undefined || there === was ? here : there) ?? was ?? "\n";
}

/**
 * Joins two edits of `base`, line by line. What both did at one place is done once. A line that
 * either of them added is in the result, and one that either deleted is not, unless `clashes` says
 * that both changed the same lines: then `mine` may lack lines of theirs, and `both` has every line
 * that either still has there. Two lines that only resemble each other are two.
 */
export function mergeText(base: string, mine: string, theirs: string): MergedText {
  const lineBreak = mergedLineBreak(base, mine, theirs);
  // WARNING: with a break after the last line too, a line added below it doesn't run into it.
  const [was = "", here = "", there = ""] = [base, mine, theirs].map(
    (text) => `${lineBreak === undefined ? text : withLineBreak(text, "\n")}\n`,
  );
  const merged = mergeLines(was, here, there);
  const finish = (text: string): string =>
    lineBreak === undefined ? text.slice(0, -1) : withLineBreak(text.slice(0, -1), lineBreak);

  return { mine: finish(merged.mine), both: finish(merged.both), clashes: merged.clashes };
}
