/** One tab stop of an expanded snippet: `$1` or `${1:text}`, as offsets into its text. */
export interface SnippetStop {
  /** The stop's number, such as 1 for `$1`. Stops with the same number change together. */
  readonly index: number;
  /** Where the stop's text starts. */
  readonly start: number;
  /** Where the stop's text ends, equal to `start` for an empty stop. */
  readonly end: number;
}

/** A snippet's text with its tab stops, `$0` included when the snippet names it. */
export interface ParsedSnippet {
  /** The text to insert, with each placeholder's text in place and the snippet syntax gone. */
  readonly text: string;
  /** The tab stops in the order they appear in `text`. */
  readonly stops: readonly SnippetStop[];
}

interface OffsetRange {
  start: number;
  end: number;
}

/** A text change as offsets into the document before it. */
export interface OffsetChange {
  /** Where the replaced text starts. */
  readonly start: number;
  /** Where the replaced text ends, equal to `start` for an insertion. */
  readonly end: number;
  /** The text put in its place. */
  readonly text: string;
}

type SnippetNode = string | { readonly index: number; readonly children: readonly SnippetNode[] };

function readNodes(source: string, cursor: { at: number }, nested: boolean): SnippetNode[] {
  const nodes: SnippetNode[] = [];

  while (cursor.at < source.length) {
    const ch = source.charAt(cursor.at);
    const next = source.charAt(cursor.at + 1);
    const stop = ch === "$" ? /^\$(?:(\d+)|\{(\d+)([:}]))/u.exec(source.slice(cursor.at)) : null;

    if (ch === "}" && nested) {
      cursor.at += 1;
      break;
    }
    if (stop === null) {
      const escaped = ch === "\\" && /[$}\\]/u.test(next);

      nodes.push(escaped ? next : ch);
      cursor.at += escaped ? 2 : 1;
      continue;
    }
    cursor.at += stop[0].length;
    nodes.push({
      index: Number(stop[1] ?? stop[2]),
      children: stop[3] === ":" ? readNodes(source, cursor, true) : [],
    });
  }

  return nodes;
}

/**
 * Expands an LSP snippet, the tab stops and placeholders of the grammar the language servers send, into its text
 * and tab stops. A stop that repeats takes the text of its first placeholder.
 */
export function parseSnippet(source: string): ParsedSnippet {
  const nodes = readNodes(source, { at: 0 }, false);
  const rendered = (list: readonly SnippetNode[]): string =>
    list.map((node) => (typeof node === "string" ? node : rendered(node.children))).join("");
  const defaults = new Map<number, string>();
  const collect = (list: readonly SnippetNode[]): void => {
    for (const node of list) {
      if (typeof node === "string") continue;
      const text = rendered(node.children);

      if (text !== "" && !defaults.has(node.index)) defaults.set(node.index, text);
      collect(node.children);
    }
  };
  const stops: SnippetStop[] = [];
  let text = "";
  const emit = (list: readonly SnippetNode[]): void => {
    for (const node of list) {
      if (typeof node === "string") {
        text += node;
        continue;
      }
      const start = text.length;

      if (node.children.length > 0) emit(node.children);
      else text += defaults.get(node.index) ?? "";
      stops.push({ index: node.index, start, end: text.length });
    }
  };

  collect(nodes);
  emit(nodes);

  return { text, stops: stops.toSorted((a, b) => a.start - b.start || a.index - b.index) };
}

/**
 * Moves a range through one change. A change inside the range grows or shrinks it, and with `grow` so does one
 * that touches either end. A change at or before its start shifts it. Returns undefined when the change replaces
 * part of the range from outside.
 */
export function shiftRange(
  range: { readonly start: number; readonly end: number },
  change: OffsetChange,
  grow: boolean,
): { readonly start: number; readonly end: number } | undefined {
  const delta = change.text.length - (change.end - change.start);
  const inside = range.start <= change.start && change.end <= range.end;

  if (grow && inside) return { start: range.start, end: range.end + delta };
  if (change.end <= range.start) return { start: range.start + delta, end: range.end + delta };
  if (range.end <= change.start) return range;

  return inside ? { start: range.start, end: range.end + delta } : undefined;
}

/** What a snippet session asks the editor to do: select ranges, or put the caret down and end. */
export type SnippetStep =
  | { readonly kind: "select"; readonly ranges: readonly { start: number; end: number }[] }
  | { readonly kind: "finish"; readonly caret: number };

/**
 * The tab stops of an inserted snippet, kept in step with the edits made to the document. Tab moves to the next
 * stop and Shift+Tab to the one before. The session ends at `$0`, or when an edit lands outside the active stop.
 */
export class SnippetSession {
  private readonly groups: { readonly index: number; ranges: OffsetRange[] }[];

  private active = 0;

  private finalCaret: number;

  /**
   * Starts on the first stop. `stops` are document offsets, and `end` is the offset after the snippet, where the
   * caret goes last when the snippet has no `$0`.
   */
  constructor(stops: readonly SnippetStop[], end: number) {
    const byIndex = new Map<number, OffsetRange[]>();

    for (const stop of stops) {
      const list = byIndex.get(stop.index);
      const range = { start: stop.start, end: stop.end };

      if (list === undefined) byIndex.set(stop.index, [range]);
      else list.push(range);
    }
    this.finalCaret = byIndex.get(0)?.[0]?.start ?? end;
    byIndex.delete(0);
    this.groups = [...byIndex.entries()]
      .toSorted(([a], [b]) => a - b)
      .map(([index, ranges]) => ({ index, ranges }));
  }

  /** Whether the snippet has a stop to visit besides `$0`. */
  get navigable(): boolean {
    return this.groups.length > 0;
  }

  /** The ranges of the active stop, or where the caret goes once there are no stops left. */
  current(): SnippetStep {
    const group = this.groups[this.active];

    return group === undefined
      ? { kind: "finish", caret: this.finalCaret }
      : { kind: "select", ranges: group.ranges.map((range) => ({ ...range })) };
  }

  /** Every stop's ranges but `$0`, to paint. */
  placeholders(): readonly { readonly start: number; readonly end: number }[] {
    return this.groups.flatMap((group) => group.ranges.filter((range) => range.end > range.start));
  }

  /** Moves to the next or previous stop that is still in the document. */
  move(direction: 1 | -1): SnippetStep {
    let next = this.active + direction;

    while (next >= 0 && next < this.groups.length && this.groups[next]?.ranges.length === 0) {
      next += direction;
    }
    if (next < 0) return this.current();
    this.active = next;

    return this.current();
  }

  /** The first and last offsets the snippet spans. */
  extent(): { readonly start: number; readonly end: number } {
    const all = [
      ...this.groups.flatMap((group) => group.ranges),
      { start: this.finalCaret, end: this.finalCaret },
    ];

    return {
      start: Math.min(...all.map((range) => range.start)),
      end: Math.max(...all.map((range) => range.end)),
    };
  }

  /**
   * Takes the changes of one edit, each an offset range of the document before it. Returns false when a change the
   * user made falls outside the active stop, which ends the session. `programmatic` changes only move the stops.
   */
  edited(changes: readonly OffsetChange[], programmatic: boolean): boolean {
    const activeRanges = this.groups[this.active]?.ranges ?? [];

    if (
      !programmatic &&
      changes.some(
        (change) =>
          !activeRanges.some((range) => range.start <= change.start && change.end <= range.end),
      )
    ) {
      return false;
    }

    for (const change of changes.toSorted((a, b) => b.start - a.start)) {
      for (const [position, group] of this.groups.entries()) {
        group.ranges = group.ranges.flatMap((range) => {
          const moved = shiftRange(range, change, position === this.active);

          return moved === undefined ? [] : [{ ...moved }];
        });
      }
      const caret = shiftRange({ start: this.finalCaret, end: this.finalCaret }, change, false);

      this.finalCaret = caret?.start ?? change.start + change.text.length;
    }

    return true;
  }
}
