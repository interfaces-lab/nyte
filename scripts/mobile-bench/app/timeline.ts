/** A step the app or the bench wrote down, in milliseconds since 1970. */
export interface Point {
  readonly name: string;
  readonly ms: number;
  readonly pid: number;
}

type Metric = readonly [metric: string, from: string, to: string];

const METRICS: readonly Metric[] = [
  ["launch: JavaScript running", "process", "js"],
  ["launch: first paint", "process", "first"],
  ["launch: saved inbox drawn", "process", "inboxSaved"],
  ["launch: Tailscale up", "process", "node"],
  ["launch: dialled", "process", "dial"],
  ["launch: connected", "process", "socket"],
  ["launch: inbox up to date", "process", "inboxFresh"],
  ["open chat: drawn", "chatTap", "chat"],
  ["open chat: up to date, laid out", "chatTap", "chatFresh laid out"],
  ["open chat: up to date", "chatTap", "chatFresh"],
  ["live: word sent to drawn", "wordSent", "benchword1"],
  ["return: missed word drawn", "returned", "benchword2"],
];

/** Every metric this launch has both ends of. An end that never came leaves its metric out. */
export function durations(points: readonly Point[]): ReadonlyMap<string, number> {
  return new Map(
    METRICS.flatMap(([metric, from, to]) => {
      const start = points.find((point) => point.name === from);
      const end = points.find(
        (point) => point.name === to && start !== undefined && point.ms >= start.ms,
      );

      return start === undefined || end === undefined ? [] : [[metric, end.ms - start.ms] as const];
    }),
  );
}

/** The launches' values by metric, in the order the metrics happen. */
export function collectSeries(
  launches: readonly (readonly Point[])[],
): ReadonlyMap<string, readonly number[]> {
  const measured = launches.map(durations);

  return new Map(
    METRICS.flatMap(([metric]) => {
      const values = measured.flatMap((launch) => launch.get(metric) ?? []);

      return values.length === 0 ? [] : [[metric, values] as const];
    }),
  );
}
