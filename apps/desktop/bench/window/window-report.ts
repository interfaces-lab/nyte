export interface WindowRecord {
  readonly id: number;
  readonly prefix: string;
  readonly created: number;
  readonly events: readonly { readonly name: string; readonly at: number }[];
  readonly shots: readonly WindowShot[];
}

export interface WindowShot {
  readonly name: string;
  readonly file: string;
  readonly asked: number;
  readonly taken: number;
  readonly center: { readonly coverage: number; readonly lightness: number | null };
}

export type Part = "sidebar" | "transcript" | "composer" | "files";

export interface FirstSeen {
  readonly inPage: number;
  readonly frame?: number;
  readonly painted?: number;
}

export interface FrameView {
  readonly at: number;
  readonly visibility: DocumentVisibilityState;
  readonly word: number;
  readonly sidebarRows: number;
  readonly transcriptRows: number;
  readonly distanceFromEnd: number | null;
  readonly scrollTop: number | null;
}

export interface FrameSample {
  readonly label: string;
  readonly asked: number;
  readonly frames: readonly { readonly pre: FrameView; readonly post: FrameView }[];
}

export interface ProbeFrame extends Readonly<Record<Part, boolean>> {
  readonly at: number;
  readonly splash: "hold" | "shown" | "leaving" | null;
}

export interface ProbeData {
  readonly start: number;
  readonly gate: number | null;
  readonly frames: readonly ProbeFrame[];
  readonly url: string;
  readonly visibility: readonly { readonly state: DocumentVisibilityState; readonly at: number }[];
  readonly firsts: Partial<Record<Part, FirstSeen>>;
  readonly words: readonly {
    readonly at: number;
    readonly word: number;
    readonly visibility: DocumentVisibilityState;
  }[];
  readonly reveals: readonly FrameSample[];
  readonly now: number;
}

export interface Spread {
  readonly n: number;
  readonly median: number;
  readonly p90: number;
  readonly max: number;
}

const round = (value: number): number => Math.round(value * 10) / 10;

export function spread(values: readonly number[]): Spread {
  if (values.length === 0) return { n: 0, median: Number.NaN, p90: Number.NaN, max: Number.NaN };
  const sorted = values.toSorted((a, b) => a - b);
  const at = (q: number): number =>
    sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)] ?? Number.NaN;

  return {
    n: sorted.length,
    median: round(at(0.5)),
    p90: round(at(0.9)),
    max: round(sorted.at(-1) ?? Number.NaN),
  };
}

function firstEvent(record: WindowRecord, name: string): number | undefined {
  return record.events.find((event) => event.name === name)?.at;
}

export interface RevealTiming {
  readonly createdToShowMs: number;
  readonly createdToWindowReadyMs: number | null;
  readonly createdToReadyMs: number | null;
  readonly readyToShowToWindowReadyMs: number | null;
  readonly shownNotReadyMs: number | null;
  readonly missingAtShow: readonly Part[];
  readonly gateToReadyMs: number | null;
  readonly gateToHandOverMs: number | null;
  readonly readyToShowToGateMs: number | null;
  readonly splash: boolean;
  readonly splashMs: number | null;
  readonly emptyFrames: number;
}

export function revealTiming(
  record: WindowRecord,
  probe: ProbeData,
  needs: readonly Part[],
): RevealTiming | undefined {
  const show = firstEvent(record, "show");

  if (show === undefined) return undefined;
  const ready = firstEvent(record, "window-ready");
  const readyToShow = firstEvent(record, "ready-to-show");
  const painted = needs.map((part) => probe.firsts[part]?.painted);
  const readyAt = painted.every((at) => at !== undefined) ? Math.max(...painted) : undefined;

  return {
    createdToShowMs: round(show - record.created),
    createdToWindowReadyMs: ready === undefined ? null : round(ready - record.created),
    createdToReadyMs: readyAt === undefined ? null : round(readyAt - record.created),
    readyToShowToWindowReadyMs:
      ready === undefined || readyToShow === undefined ? null : round(ready - readyToShow),
    shownNotReadyMs: readyAt === undefined ? null : round(Math.max(0, readyAt - show)),
    missingAtShow: needs.filter((part) => {
      const inPage = probe.firsts[part]?.inPage;

      return inPage === undefined || inPage > show;
    }),
    gateToReadyMs:
      probe.gate === null || readyAt === undefined ? null : round(readyAt - probe.gate),
    gateToHandOverMs: handOver(probe),
    readyToShowToGateMs:
      probe.gate === null || readyToShow === undefined ? null : round(probe.gate - readyToShow),
    ...onScreen(
      probe.frames.filter((frame) => frame.at >= show),
      show,
      needs,
    ),
  };
}

function handOver(probe: ProbeData): number | null {
  const gate = probe.gate;
  const frame = probe.frames.find(
    (one) => gate !== null && one.at >= gate && one.splash !== "hold" && one.splash !== "shown",
  );

  return gate === null || frame === undefined ? null : round(frame.at - gate);
}

function onScreen(
  frames: readonly ProbeFrame[],
  show: number,
  needs: readonly Part[],
): Pick<RevealTiming, "splash" | "splashMs" | "emptyFrames"> {
  const covered = (frame: ProbeFrame): boolean =>
    frame.splash === "hold" || frame.splash === "shown";
  const splash = frames[0]?.splash === "shown";
  const handed = frames.find((frame) => !covered(frame));

  return {
    splash,
    splashMs: splash && handed !== undefined ? round(handed.at - show) : null,
    emptyFrames: frames.filter((frame) => !covered(frame) && needs.some((part) => !frame[part]))
      .length,
  };
}

export interface Sent {
  readonly at: number;
  readonly word: number;
}

export function streamLag(
  sent: readonly Sent[],
  words: ProbeData["words"],
  from: number,
  to: number,
  end: number,
): Spread {
  const lags = sent
    .filter((chunk) => chunk.at >= from && chunk.at < to)
    .map((chunk) => {
      const reached = words.find((seen) => seen.word >= chunk.word);

      return (reached?.at ?? end) - chunk.at;
    });

  return spread(lags);
}

export interface RevealFrames {
  readonly firstFrameMs: number | null;
  readonly firstFrameWordsBehind: number | null;
  readonly firstFrameDistanceFromEnd: number | null;
  readonly scrolledToEndAtFrame: number | null;
  readonly frames: readonly {
    readonly ms: number;
    readonly word: number;
    readonly behind: number;
    readonly distanceFromEnd: number | null;
  }[];
}

export function revealFrames(
  sample: FrameSample | undefined,
  sent: readonly Sent[],
  revealAt: number,
): RevealFrames {
  const frames = (sample?.frames ?? []).map(({ post }) => ({
    ms: round(post.at - revealAt),
    word: post.word,
    behind: Math.max(0, (sent.findLast((chunk) => chunk.at <= post.at)?.word ?? 0) - post.word),
    distanceFromEnd: post.distanceFromEnd,
  }));
  const first = frames[0];
  const away = (frame: (typeof frames)[number]): boolean => (frame.distanceFromEnd ?? 0) > 2;
  const settled =
    first !== undefined && away(first) ? frames.findIndex((frame) => !away(frame)) : -1;

  return {
    firstFrameMs:
      sample?.frames[0] === undefined ? null : round(sample.frames[0].pre.at - revealAt),
    firstFrameWordsBehind: first?.behind ?? null,
    firstFrameDistanceFromEnd: first?.distanceFromEnd ?? null,
    scrolledToEndAtFrame: settled === -1 ? null : settled + 1,
    frames,
  };
}
