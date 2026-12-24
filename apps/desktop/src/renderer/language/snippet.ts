export interface SnippetStop {
  readonly index: number;
  readonly start: number;
  readonly end: number;
}

interface ParsedSnippet {
  readonly text: string;
  readonly stops: readonly SnippetStop[];
}

interface OffsetRange {
  start: number;
  end: number;
}

export interface OffsetChange {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

const STOP = /^\$(?:(\d+)|\{(\d+)([:}]))/u;

const CHOICE = /^\$\{(\d+)\|((?:\\.|[^\\,|])+)(?:,(?:\\.|[^\\,|])+)*\|\}/su;

const VARIABLE = /^\$(?:[a-z_]\w*|\{[a-z_]\w*([:}]))/iu;

type SnippetNode = string | { readonly index: number; readonly children: readonly SnippetNode[] };

function readNodes(source: string, cursor: { at: number }, nested: boolean): SnippetNode[] {
  const nodes: SnippetNode[] = [];

  while (cursor.at < source.length) {
    const ch = source.charAt(cursor.at);
    const next = source.charAt(cursor.at + 1);
    const rest = ch === "$" ? source.slice(cursor.at) : "";
    const stop = STOP.exec(rest);
    const choice = CHOICE.exec(rest);
    const variable = VARIABLE.exec(rest);

    if (ch === "}" && nested) {
      cursor.at += 1;
      break;
    }
    if (choice !== null) {
      cursor.at += choice[0].length;
      nodes.push({
        index: Number(choice[1]),
        children: [(choice[2] ?? "").replaceAll(/\\([\\,|])/gu, "$1")],
      });
      continue;
    }
    if (variable !== null) {
      cursor.at += variable[0].length;
      if (variable[1] === ":") nodes.push(...readNodes(source, cursor, true));
      continue;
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

type SnippetStep =
  | { readonly kind: "select"; readonly ranges: readonly { start: number; end: number }[] }
  | { readonly kind: "finish"; readonly caret: number };

export class SnippetSession {
  private readonly groups: { readonly index: number; ranges: OffsetRange[] }[];

  private active = 0;

  private finalCaret: number;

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

  get navigable(): boolean {
    return this.groups.length > 0;
  }

  current(): SnippetStep {
    const group = this.groups[this.active];

    return group === undefined
      ? { kind: "finish", caret: this.finalCaret }
      : { kind: "select", ranges: group.ranges.map((range) => ({ ...range })) };
  }

  placeholders(): readonly { readonly start: number; readonly end: number }[] {
    return this.groups.flatMap((group) => group.ranges.filter((range) => range.end > range.start));
  }

  move(direction: 1 | -1): SnippetStep {
    let next = this.active + direction;

    while (next >= 0 && next < this.groups.length && this.groups[next]?.ranges.length === 0) {
      next += direction;
    }
    if (next < 0) return this.current();
    this.active = next;

    return this.current();
  }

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
