/** Measured values by metric, one value per app launch. */
export type Series = ReadonlyMap<string, readonly number[]>;

/** How far each metric moves between runs of one build. */
export type Floors = Readonly<Record<string, number>>;

const THRESHOLD = 0.05;
const DEFAULT_FLOOR_MS = 8;

/** The middle of the values, or the mean of the middle two. */
export function median(values: readonly number[]): number {
  const ordered = [...values].sort((a, b) => a - b);
  const middle = Math.floor(ordered.length / 2);

  return ordered.length % 2 === 1
    ? (ordered[middle] ?? Number.NaN)
    : ((ordered[middle - 1] ?? Number.NaN) + (ordered[middle] ?? Number.NaN)) / 2;
}

/** The nearest-rank 90th percentile, so it is always a value that was measured. */
export function p90(values: readonly number[]): number {
  const ordered = [...values].sort((a, b) => a - b);

  return ordered[Math.ceil(ordered.length * 0.9) - 1] ?? Number.NaN;
}

/** The 95% interval of median(b) - median(a), from a fixed seed so that a rerun agrees. */
export function differenceInterval(
  a: readonly number[],
  b: readonly number[],
): readonly [low: number, high: number] {
  let seed = 24_301;
  const random = (): number => {
    seed = (seed + 1_831_565_813) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;

    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  const resampled = (values: readonly number[]): number =>
    median(values.map(() => values[Math.floor(random() * values.length)] ?? Number.NaN));
  const differences = Array.from({ length: 2000 }, () => resampled(b) - resampled(a)).sort(
    (x, y) => x - y,
  );

  return [differences[49] ?? Number.NaN, differences[1949] ?? Number.NaN];
}

/** A Markdown table of two builds. A metric counts as moved only when its whole interval clears its floor. */
export function compareTable(before: Series, after: Series, floors: Floors = {}): string {
  const rows = [...before].map(([metric, a]) => {
    const b = after.get(metric) ?? [];
    if (a.length < 2 || b.length < 2) return `| ${metric} | too few launches | | | | |`;
    const [low, high] = differenceInterval(a, b);
    const was = median(a);
    const change = median(b) - was;
    const floor = Math.max(floors[metric] ?? DEFAULT_FLOOR_MS, was * THRESHOLD);
    const verdict = high < -floor ? "faster" : low > floor ? "slower" : "";

    return `| ${metric} | ${ms(was)} | ${ms(median(b))} | ${ms(change)} | ${ms(low)} to ${ms(high)} | ${verdict} |`;
  });

  return [
    "| ms | before | after | change | 95% interval | |",
    "| :-- | --: | --: | --: | --: | :-- |",
    ...rows,
  ].join("\n");
}

/** A Markdown table of one build. */
export function runTable(series: Series): string {
  const rows = [...series].map(
    ([metric, values]) =>
      `| ${metric} | ${ms(median(values))} | ${ms(p90(values))} | ${String(values.length)} |`,
  );

  return ["| ms | median | p90 | launches |", "| :-- | --: | --: | --: |", ...rows].join("\n");
}

/** The change each metric shows between two runs of the same build, which a real one has to exceed. */
export function noiseFloors(a: Series, b: Series): Floors {
  return Object.fromEntries(
    [...a].flatMap(([metric, first]) => {
      const second = b.get(metric);
      if (second === undefined || first.length < 2 || second.length < 2) return [];
      const [low, high] = differenceInterval(first, second);

      return [
        [metric, Math.max((high - low) / 4, Math.abs(median(second) - median(first)))] as const,
      ];
    }),
  );
}

function ms(value: number): string {
  return value.toFixed(0);
}
