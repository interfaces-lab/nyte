import type { EditorSelection, Position, TextDocument } from "@nyte-ai/ui/diffs/edit";

/** A replacement in the document as it was before the command, by offset. */
export interface OffsetEdit {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

/** An editing command's work: its edits, as one undo step, and the selections it leaves once they're made. */
export interface CommandEdit {
  readonly edits: readonly OffsetEdit[];
  readonly selections: (document: TextDocument) => EditorSelection[];
}

/** The selections a selection command makes, and whether the occurrence chain they start matches whole words. */
export interface OccurrenceStep {
  readonly selections: EditorSelection[];
  readonly wholeWord: boolean;
}

const WORD_CHARACTER = /[\p{L}\p{N}_]/u;

/**
 * Deletes every line a caret or selection touches, the way GoLand's Delete Line does. A selection ending at column 0
 * keeps that line. The last line takes the line break before it. Each caret keeps its column, clamped, on the line
 * that moves up into its place.
 */
export function deleteLines(
  document: TextDocument,
  selections: readonly EditorSelection[],
): CommandEdit {
  const blocks = lineBlocks(selections);
  const lastLine = document.lineCount - 1;
  let removed = 0;
  const landings: { readonly line: number; readonly sourceLine: number }[] = [];

  const edits = blocks.map((block) => {
    landings.push(
      block.endLine < lastLine
        ? { line: block.startLine - removed, sourceLine: block.endLine + 1 }
        : block.startLine > 0
          ? { line: block.startLine - 1 - removed, sourceLine: block.startLine - 1 }
          : { line: 0, sourceLine: -1 },
    );
    const start =
      block.endLine < lastLine || block.startLine === 0
        ? lineStart(document, block.startLine)
        : lineEnd(document, block.startLine - 1);
    const end =
      block.endLine < lastLine
        ? lineStart(document, block.endLine + 1)
        : lineEnd(document, block.endLine);

    removed += block.endLine - block.startLine + 1;

    return { start, end, text: "" };
  });

  const landingLengths = landings.map((landing) =>
    landing.sourceLine < 0 ? 0 : document.getLineLength(landing.sourceLine),
  );

  const targets = selections.map((selection) => {
    const caret = selectionCaret(selection);
    const covering = blocks.findIndex(
      (block) => caret.line >= block.startLine && caret.line <= block.endLine,
    );
    const index =
      covering < 0
        ? blocks.findIndex(
            (block) =>
              selection.start.line >= block.startLine && selection.start.line <= block.endLine,
          )
        : covering;
    const landing = landings[index] ?? { line: 0 };

    return { line: landing.line, character: Math.min(caret.character, landingLengths[index] ?? 0) };
  });

  return {
    edits: edits.filter((edit) => edit.end > edit.start),
    selections: () => targets.map(collapsed),
  };
}

/**
 * Joins lines the way GoLand's Join Lines does. A caret, or a selection on one line, joins the next line onto its
 * line; a longer selection joins all of its lines. The joined line loses its indent and the line before it its
 * trailing whitespace, with one space between them, or none when the next line starts with `)`, `]`, `}` or `.`, or
 * the line ends with `(` or `[`. A caret lands at the join; a selection keeps covering the same text.
 */
export function joinLines(
  document: TextDocument,
  selections: readonly EditorSelection[],
): CommandEdit {
  const lastLine = document.lineCount - 1;
  const joins = new Set<number>();

  for (const selection of selections) {
    const startLine = selection.start.line;
    let endLine = selectionLastLine(selection);

    if (endLine === startLine) endLine = startLine + 1;
    endLine = Math.min(endLine, lastLine);

    for (let line = startLine; line < endLine; line++) joins.add(line);
  }

  const runs: { firstLine: number; lastLine: number }[] = [];

  for (const line of [...joins].toSorted((a, b) => a - b)) {
    const previous = runs.at(-1);

    if (previous !== undefined && previous.lastLine === line) previous.lastLine = line + 1;
    else runs.push({ firstLine: line, lastLine: line + 1 });
  }

  const joined = runs.map((run) => {
    let text = document.getLineText(run.firstLine);
    const lines = [{ base: 0, lead: 0, keep: Infinity }];
    const joints: number[] = [];

    for (let line = run.firstLine + 1; line <= run.lastLine; line++) {
      const left = text.replace(/[ \t]+$/u, "");
      const next = document.getLineText(line);
      const right = next.replace(/^[ \t]+/u, "");
      const separator =
        left === "" || right === "" || /^[)\]}.]/u.test(right) || /[([]$/u.test(left) ? "" : " ";
      const previous = lines.at(-1);

      if (previous !== undefined) previous.keep = Math.max(0, left.length - previous.base);
      joints.push(left.length);
      lines.push({
        base: left.length + separator.length,
        lead: next.length - right.length,
        keep: Infinity,
      });
      text = left + separator + right;
    }

    return {
      run,
      lines,
      joints,
      edit: {
        start: lineStart(document, run.firstLine),
        end: lineEnd(document, run.lastLine),
        text,
      },
    };
  });

  const deltas = shifts(joined.map((join) => join.edit));
  const edits = joined.map((join) => join.edit);

  const mapPosition = (position: Position): number => {
    const index = joined.findIndex(
      ({ run }) => position.line >= run.firstLine && position.line <= run.lastLine,
    );
    const join = joined[index];

    if (join === undefined) return remapOffset(document.offsetAt(position), edits);
    const line = join.lines[position.line - join.run.firstLine] ?? {
      base: 0,
      lead: 0,
      keep: Infinity,
    };

    return (
      join.edit.start +
      (deltas[index] ?? 0) +
      line.base +
      Math.max(0, Math.min(position.character - line.lead, line.keep))
    );
  };

  const pairs = selections.map((selection): readonly [number, number] => {
    if (selectsNothing(selection)) {
      const index = joined.findIndex(
        ({ run }) => selection.start.line >= run.firstLine && selection.start.line < run.lastLine,
      );
      const join = joined[index];
      const caret =
        join === undefined
          ? mapPosition(selection.start)
          : join.edit.start +
            (deltas[index] ?? 0) +
            (join.joints[selection.start.line - join.run.firstLine] ?? 0);

      return [caret, caret];
    }

    const start = mapPosition(selection.start);
    const end = mapPosition(selection.end);

    return selection.direction === -1 ? [end, start] : [start, end];
  });

  return {
    edits: edits.filter((edit) => document.getTextSlice(edit.start, edit.end) !== edit.text),
    selections: (after) => pairs.map(([anchor, focus]) => fromOffsets(after, anchor, focus)),
  };
}

/**
 * Toggles case the way GoLand's Toggle Case does. A collapsed caret first selects the identifier word under it. When
 * any selected text has a lowercase letter, every selection becomes uppercase; otherwise every one becomes lowercase.
 * The selections stay on the changed text.
 */
export function toggleCase(
  document: TextDocument,
  selections: readonly EditorSelection[],
): CommandEdit {
  const ranges = selections.map((selection) =>
    selectsNothing(selection) ? (wordSelection(document, selection) ?? selection) : selection,
  );
  const offsets = ranges.map((range) => selectionOffsets(document, range));
  const texts = offsets.map(([start, end]) => document.getTextSlice(start, end));
  const upper = texts.some((text) => text !== text.toUpperCase());
  const byStart = new Map<number, OffsetEdit>();

  for (const [index, [start, end]] of offsets.entries()) {
    if (start === end || byStart.has(start)) continue;
    const text = texts[index] ?? "";

    byStart.set(start, { start, end, text: upper ? text.toUpperCase() : text.toLowerCase() });
  }

  let previousEnd = -1;

  for (const edit of [...byStart.values()].toSorted((a, b) => a.start - b.start)) {
    if (edit.start < previousEnd) byStart.delete(edit.start);
    else previousEnd = edit.end;
  }

  const edits = [...byStart.values()].toSorted((a, b) => a.start - b.start);
  const deltas = new Map(shifts(edits).map((delta, index) => [edits[index]?.start, delta]));

  const pairs = ranges.map((range, index): readonly [number, number] => {
    const [start, end] = offsets[index] ?? [0, 0];
    const edit = byStart.get(start);
    const nextStart =
      edit === undefined ? remapOffset(start, edits) : start + (deltas.get(start) ?? 0);
    const nextEnd = edit === undefined ? remapOffset(end, edits) : nextStart + edit.text.length;

    return range.direction === -1 ? [nextEnd, nextStart] : [nextStart, nextEnd];
  });

  return {
    edits: edits.filter((edit) => document.getTextSlice(edit.start, edit.end) !== edit.text),
    selections: (after) => pairs.map(([anchor, focus]) => fromOffsets(after, anchor, focus)),
  };
}

/**
 * Opens a line above each caret's line, the way GoLand's Start New Line Before does. The new line takes the caret
 * line's indent, and the caret moves onto it.
 */
export function startNewLineBefore(
  document: TextDocument,
  selections: readonly EditorSelection[],
): CommandEdit {
  const caretLines = selections.map((selection) => selectionCaret(selection).line);
  const lines = [...new Set(caretLines)].toSorted((a, b) => a - b);
  const indents = new Map<number, string>();

  const edits = lines.map((line) => {
    const text = document.getLineText(line);
    const indent = text.slice(0, text.length - text.replace(/^[ \t]+/u, "").length);
    const at = lineStart(document, line);

    indents.set(line, indent);

    return { start: at, end: at, text: `${indent}\n` };
  });

  const targets = caretLines.map((line) => ({
    line: line + lines.indexOf(line),
    character: indents.get(line)?.length ?? 0,
  }));

  return { edits, selections: () => targets.map(collapsed) };
}

/**
 * Selects the next occurrence the way GoLand's Select Next Occurrence does. When the primary selection is a bare
 * caret, every bare caret selects the identifier word under it and the chain becomes whole-word. Otherwise the next
 * case-sensitive match of the primary selection's text after it, wrapping to the document start, that overlaps no
 * selection (whole-word when the chain is) is added as the new primary selection. Undefined when nothing changes.
 */
export function selectNextOccurrence(
  document: TextDocument,
  selections: readonly EditorSelection[],
  wholeWord: boolean,
): OccurrenceStep | undefined {
  const primary = selections.at(-1);

  if (primary === undefined) return undefined;

  if (selectsNothing(primary)) {
    const expanded = selections.map((selection) =>
      selectsNothing(selection) ? (wordSelection(document, selection) ?? selection) : selection,
    );

    if (expanded.every((selection, index) => selection === selections[index])) return undefined;

    return { selections: expanded, wholeWord: true };
  }

  const text = document.getTextSlice(0, lineEnd(document, document.lineCount - 1));
  const [start, end] = selectionOffsets(document, primary);
  const needle = text.slice(start, end);
  const occupied = selections.map((selection) => selectionOffsets(document, selection));
  const match =
    findOccurrence(text, needle, end, wholeWord, occupied) ??
    findOccurrence(text, needle, 0, wholeWord, occupied);

  if (match === undefined) return undefined;
  const matchEnd = match + needle.length;

  return {
    selections: [
      ...selections,
      fromOffsets(
        document,
        primary.direction === -1 ? matchEnd : match,
        primary.direction === -1 ? match : matchEnd,
      ),
    ],
    wholeWord,
  };
}

/**
 * Selects every occurrence of the primary selection's text, or of the identifier word at a bare primary caret (then
 * whole-word), the way GoLand's Select All Occurrences does. The occurrence the primary selection covered stays
 * primary. Undefined when there is nothing to match.
 */
export function selectAllOccurrences(
  document: TextDocument,
  selections: readonly EditorSelection[],
  wholeWord: boolean,
): OccurrenceStep | undefined {
  const primary = selections.at(-1);

  if (primary === undefined) return undefined;
  const range = selectsNothing(primary) ? wordSelection(document, primary) : primary;

  if (range === undefined) return undefined;
  const whole = selectsNothing(primary) || wholeWord;
  const text = document.getTextSlice(0, lineEnd(document, document.lineCount - 1));
  const [start, end] = selectionOffsets(document, range);
  const needle = text.slice(start, end);
  const matches: number[] = [];

  for (
    let index = findOccurrence(text, needle, 0, whole, []);
    index !== undefined;
    index = findOccurrence(text, needle, index + needle.length, whole, [])
  ) {
    matches.push(index);
  }

  const ordered = [
    ...matches.filter((match) => match !== start),
    ...matches.filter((match) => match === start),
  ];

  return {
    selections: ordered.map((match) => fromOffsets(document, match, match + needle.length)),
    wholeWord: whole,
  };
}

/**
 * Puts one caret at the end of every line each selection covers, the way GoLand's Add Caret per Selected Line does.
 * A selection ending at column 0 leaves that line out.
 */
export function addCaretPerSelectedLine(
  document: TextDocument,
  selections: readonly EditorSelection[],
): EditorSelection[] {
  const lines = new Set<number>();

  for (const selection of selections) {
    for (let line = selection.start.line; line <= selectionLastLine(selection); line++) {
      lines.add(line);
    }
  }

  return [...lines]
    .toSorted((a, b) => a - b)
    .map((line) => collapsed({ line, character: document.getLineLength(line) }));
}

/**
 * Adds a caret on the line above (`direction` -1) or below (1) each caret, at the same column clamped to that line's
 * end. The clone furthest in the direction becomes primary. Undefined when no caret has a line to clone to.
 */
export function cloneCarets(
  document: TextDocument,
  selections: readonly EditorSelection[],
  direction: -1 | 1,
): EditorSelection[] | undefined {
  const clones = selections
    .map(selectionCaret)
    .filter((caret) => caret.line + direction >= 0 && caret.line + direction < document.lineCount)
    .map((caret) => ({
      line: caret.line + direction,
      character: Math.min(caret.character, document.getLineLength(caret.line + direction)),
    }))
    .toSorted((a, b) => (a.line - b.line) * direction);

  return clones.length === 0 ? undefined : [...selections, ...clones.map(collapsed)];
}

function selectionCaret(selection: EditorSelection): Position {
  return selection.direction === -1 ? selection.start : selection.end;
}

function selectsNothing(selection: EditorSelection): boolean {
  return (
    selection.start.line === selection.end.line &&
    selection.start.character === selection.end.character
  );
}

function collapsed(position: Position): EditorSelection {
  return { start: position, end: position, direction: 0 };
}

function selectionLastLine(selection: EditorSelection): number {
  return selection.end.line > selection.start.line && selection.end.character === 0
    ? selection.end.line - 1
    : selection.end.line;
}

function lineBlocks(
  selections: readonly EditorSelection[],
): { startLine: number; endLine: number }[] {
  const blocks = selections
    .map((selection) => ({
      startLine: selection.start.line,
      endLine: selectionLastLine(selection),
    }))
    .toSorted((a, b) => a.startLine - b.startLine || a.endLine - b.endLine);
  const merged: { startLine: number; endLine: number }[] = [];

  for (const block of blocks) {
    const previous = merged.at(-1);

    if (previous !== undefined && block.startLine <= previous.endLine + 1) {
      previous.endLine = Math.max(previous.endLine, block.endLine);
    } else {
      merged.push({ ...block });
    }
  }

  return merged;
}

function lineStart(document: TextDocument, line: number): number {
  return document.offsetAt({ line, character: 0 });
}

function lineEnd(document: TextDocument, line: number): number {
  return document.offsetAt({ line, character: document.getLineLength(line) });
}

function selectionOffsets(
  document: TextDocument,
  selection: EditorSelection,
): readonly [number, number] {
  return [document.offsetAt(selection.start), document.offsetAt(selection.end)];
}

function fromOffsets(document: TextDocument, anchor: number, focus: number): EditorSelection {
  return {
    start: document.positionAt(Math.min(anchor, focus)),
    end: document.positionAt(Math.max(anchor, focus)),
    direction: anchor === focus ? 0 : anchor < focus ? 1 : -1,
  };
}

function shifts(edits: readonly OffsetEdit[]): number[] {
  let delta = 0;

  return edits.map((edit) => {
    const before = delta;

    delta += edit.text.length - (edit.end - edit.start);

    return before;
  });
}

function remapOffset(offset: number, edits: readonly OffsetEdit[]): number {
  let delta = 0;

  for (const edit of edits) {
    if (offset < edit.start) break;

    if (offset >= edit.end) delta += edit.text.length - (edit.end - edit.start);
    else return edit.start + delta + edit.text.length;
  }

  return offset + delta;
}

function wordSelection(
  document: TextDocument,
  selection: EditorSelection,
): EditorSelection | undefined {
  const { line, character } = selection.start;
  const text = document.getLineText(line);
  let start = character;
  let end = character;

  while (end < text.length && WORD_CHARACTER.test(text.charAt(end))) end++;

  while (start > 0 && WORD_CHARACTER.test(text.charAt(start - 1))) start--;

  if (start === end) return undefined;

  return { start: { line, character: start }, end: { line, character: end }, direction: 1 };
}

function findOccurrence(
  text: string,
  needle: string,
  from: number,
  wholeWord: boolean,
  occupied: readonly (readonly [number, number])[],
): number | undefined {
  for (
    let index = text.indexOf(needle, from);
    index >= 0;
    index = text.indexOf(needle, index + 1)
  ) {
    const end = index + needle.length;
    const bounded =
      !wholeWord ||
      ((index === 0 || !WORD_CHARACTER.test(text.charAt(index - 1))) &&
        (end >= text.length || !WORD_CHARACTER.test(text.charAt(end))));

    if (bounded && !occupied.some(([start, stop]) => index < stop && end > start)) return index;
  }

  return undefined;
}
