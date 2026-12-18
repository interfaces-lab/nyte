/** What the bench's main hook (`electron-main.mjs`) noted about one window. */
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
  /** The middle 120 points of the page: how much of it is drawn, and how light that is, 0 to 1. */
  readonly center: { readonly coverage: number; readonly lightness: number | null };
}

/** The parts of a window the probe (`probe-preload.cjs`) watches for. */
export type Part = "sidebar" | "transcript" | "composer" | "files";

export interface FirstSeen {
  readonly inPage: number;
  /** The frame after it was in the page, and the task after that frame. */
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

/** What one frame held: the splash's state on `<html>`, and which parts were in the page. */
export interface ProbeFrame extends Readonly<Record<Part, boolean>> {
  readonly at: number;
  readonly splash: "hold" | "shown" | "leaving" | null;
}

export interface ProbeData {
  readonly start: number;
  /** When the page's reveal gate started; null on a page without one. */
  readonly gate: number | null;
  /** The page's frames for its first seconds. */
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
  /** From `ready-to-show` to the page's `windowReady`: main shows the window anyway once it passes its safety timeout. */
  readonly readyToShowToWindowReadyMs: number | null;
  /** How long the window was on screen before the frame that held every part it needs. */
  readonly shownNotReadyMs: number | null;
  /** The parts that weren't in the page yet when the window showed. */
  readonly missingAtShow: readonly Part[];
  /** From the page's reveal gate to the frame that held every part it needs. */
  readonly gateToReadyMs: number | null;
  /** From the page's reveal gate to the first frame the splash no longer covered: when the gate let the app show. */
  readonly gateToHandOverMs: number | null;
  /** From `ready-to-show`, the page's first paint, to its reveal gate starting. */
  readonly readyToShowToGateMs: number | null;
  /** Whether the window showed with the splash up. */
  readonly splash: boolean;
  /** How long the splash stayed on screen, from the show to the frame that started handing over. */
  readonly splashMs: number | null;
  /** Frames on screen without the splash over them that lacked a part the window needs. */
  readonly emptyFrames: number;
}

/** When a window showed against when the parts it needs were first painted; null where a part never came. */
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

/** How long each word sent in [from, to) took to reach the page; a word that never came counts until `end`. */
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

/** The last word the engine had sent by `at`. */
export function sentBy(sent: readonly Sent[], at: number): number {
  let word = 0;

  for (const chunk of sent) {
    if (chunk.at <= at) word = chunk.word;
  }

  return word;
}

export interface RevealFrames {
  /** From the reveal to the first frame. */
  readonly firstFrameMs: number | null;
  /** Words the first painted frame was behind what the engine had sent by then. */
  readonly firstFrameWordsBehind: number | null;
  readonly firstFrameDistanceFromEnd: number | null;
  /** The frame, counting from 1, that first stood at the end after one that didn't; null if none moved there. */
  readonly scrolledToEndAtFrame: number | null;
  readonly frames: readonly {
    readonly ms: number;
    readonly word: number;
    readonly behind: number;
    readonly distanceFromEnd: number | null;
  }[];
}

/** Reads the frames painted after a reveal at `revealAt`: what each held, against what had been sent. */
export function revealFrames(
  sample: FrameSample | undefined,
  sent: readonly Sent[],
  revealAt: number,
): RevealFrames {
  const frames = (sample?.frames ?? []).map(({ post }) => ({
    ms: round(post.at - revealAt),
    word: post.word,
    behind: Math.max(0, sentBy(sent, post.at) - post.word),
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
