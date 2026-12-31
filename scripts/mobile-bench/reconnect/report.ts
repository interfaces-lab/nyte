import { median, p90 } from "../app/compare.ts";

/** One return to the app, or one cold start. */
export interface Return {
  readonly group: string;
  readonly connectMs: number;
  readonly dials: number;
  /** What the app said about its connection meanwhile. */
  readonly words: readonly string[];
}

/** A Markdown table with a line per group, in the order they were first measured. */
export function returnTable(returns: readonly Return[]): string {
  const rows = [...grouped(returns, ({ group }) => group)].map(([group, each]) => {
    const took = each.map(({ connectMs }) => connectMs);
    const redialled = each.filter(({ dials }) => dials > 1).length;
    const words = each.flatMap((one) => one.words).join(", ") || "nothing";

    return `| ${group} | ${took.length} | ${median(took).toFixed(0)} | ${p90(took).toFixed(0)} | ${Math.max(...took).toFixed(0)} | ${redialled} | ${words} |`;
  });

  return [
    "| | returns | median ms | p90 | worst | dialled again | it said |",
    "| :-- | --: | --: | --: | --: | --: | :-- |",
    ...rows,
  ].join("\n");
}

/** The items by the name each has, with the names in the order they first come up. */
export function grouped<T>(
  items: readonly T[],
  name: (item: T) => string,
): ReadonlyMap<string, readonly T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const group = groups.get(name(item));
    if (group === undefined) groups.set(name(item), [item]);
    else group.push(item);
  }

  return groups;
}
