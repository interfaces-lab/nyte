import type { Connection } from "@nyte-ai/sdk/connect";
import type { IdChat } from "@nyte-ai/sdk/server";
import "@nyte-ai/ui/styles/schema.stylex";
import { applyDisplayMode } from "@nyte-ai/ui/appearance";
import { ToastProvider } from "@nyte-ai/ui/toast";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { MotionConfig } from "motion/react";
import { Profiler, StrictMode } from "react";
import type { ProfilerOnRenderCallback, ReactElement, ReactNode } from "react";
import { flushSync } from "react-dom";
import { renderToStaticMarkup } from "react-dom/server";
import "../../src/renderer/theme/faces.ts";
import "../../src/renderer/theme/global.css";
import "../../src/renderer/theme/tokens.stylex.ts";
import { useDeferred } from "../../src/renderer/markdown/lazy-modules.tsx";
import { ChatScreen } from "../../src/renderer/screens/chat-screen.tsx";
import { fakeServer, FOLDER, NORMAL } from "./chat-switch-server.ts";
import {
  describe,
  largest,
  ms,
  NativeResizeObserver,
  nativeFrame,
  nextTask,
  shape,
} from "./chat-switch-timing.ts";
import type { Callback } from "./chat-switch-timing.ts";
import type { Answering, Chat, FakeServer, Served } from "./chat-switch-server.ts";
import { rowsInFrame, scrollToMiddle, turnOrder } from "./chat-switch-rows.ts";
import type { LeftReading, RowsInFrame } from "./chat-switch-rows.ts";
import { ChatStage } from "../../src/renderer/screens/chat-stage.tsx";
import { TrustDialogHost } from "../../src/renderer/screens/folder-trust.tsx";

export const QUIET_MS = 300;
export const GIVE_UP_MS = 15_000;
const LATE_KINDS = 15;
const TIMELINE = 240;

const SKELETON = '[role="status"][aria-label="Loading chat"]';
const PLACEHOLDER = '[data-row-key^="steps:"]';
const CODE = "figure pre code";
const EMPTY_CODE = '[data-nyte-island="code"]:not(:has(pre code))';
const VIEWPORT = '[role="region"][aria-label="Messages"]';

const NO_RECORDS: readonly never[] = [];

/** One Profiler's report of a commit. Only `react-dom/profiling` reports, never the production build. */
export interface Profiled {
  readonly id: string;
  readonly phase: "mount" | "update" | "nested-update";
  readonly actualDuration: number;
  readonly baseDuration: number;
  readonly startTime: number;
  readonly commitTime: number;
}

const profiled: Profiled[] = [];

const onRender: ProfilerOnRenderCallback = (
  id,
  phase,
  actualDuration,
  baseDuration,
  startTime,
  commitTime,
) => {
  profiled.push({ id, phase, actualDuration, baseDuration, startTime, commitTime });
};

function Window({
  connection,
  chatId,
}: {
  readonly connection: Connection;
  readonly chatId: IdChat;
}): ReactElement {
  return (
    <Profiler id="window" onRender={onRender}>
      <StrictMode>
        <MotionConfig reducedMotion="user">
          <TooltipProvider>
            <ToastProvider>
              <ChatStage
                connection={connection}
                chatId={chatId}
                fallbackFolder={FOLDER}
                mac
                screen={{
                  modelsView: undefined,
                  activityRecords: NO_RECORDS,
                  chats: NO_RECORDS,
                  onOpenChat: undefined,
                  disabled: false,
                }}
              >
                <Profiler id="screen" onRender={onRender}>
                  <ChatScreen
                    key={chatId}
                    connection={connection}
                    chatId={chatId}
                    fallbackFolder={FOLDER}
                    modelsView={undefined}
                    activityRecords={NO_RECORDS}
                    chats={NO_RECORDS}
                  />
                </Profiler>
              </ChatStage>
              <TrustDialogHost />
            </ToastProvider>
          </TooltipProvider>
        </MotionConfig>
      </StrictMode>
    </Profiler>
  );
}

function HighlightProbe(): ReactElement {
  const highlight = useDeferred("highlight");

  return <i>{highlight === undefined || highlight === "failed" ? "missing" : "loaded"}</i>;
}

/** Resolves with what `sample` returns in the next frame, once its layout is done. */
export function frame<T>(sentinel: Element, sample: () => T): Promise<T> {
  return new Promise((resolve) => {
    nativeFrame(() => {
      const observer = new NativeResizeObserver(() => {
        observer.disconnect();
        resolve(sample());
      });

      observer.observe(sentinel);
    });
  });
}

export interface Scroll {
  readonly top: number;
  readonly height: number;
  readonly client: number;
  readonly fromEnd: number;
}

interface Sample {
  readonly at: number;
  readonly skeleton: boolean;
  readonly skeletonInDom: boolean;
  readonly pulse: string | undefined;
  readonly prompts: number;
  readonly responses: number;
  readonly old: boolean;
  readonly placeholders: number;
  readonly codeBlocks: number;
  readonly unhighlighted: number;
  readonly missingCode: number;
  readonly scroll: Scroll | undefined;
  readonly rows: RowsInFrame;
}

const rowSelector = (chat: Chat, kind: "prompt" | "response"): string =>
  `[data-turn-id^="${chat.turnPrefix}"] [data-row-key^="${kind}:"]`;

function read(
  stage: HTMLElement,
  to: Chat,
  from: Chat | undefined,
  follow: string | undefined,
): Sample {
  const viewport = stage.querySelector(VIEWPORT);
  const skeleton = stage.querySelector(SKELETON);
  const visible = skeleton !== null && getComputedStyle(skeleton).opacity !== "0";
  const pulsing = visible ? skeleton.firstElementChild : null;
  const blocks = [...stage.querySelectorAll(CODE)];

  return {
    at: performance.now(),
    skeleton: visible,
    skeletonInDom: skeleton !== null,
    pulse:
      pulsing === null
        ? undefined
        : `${getComputedStyle(pulsing).animationName} ${getComputedStyle(pulsing).animationDuration}`,
    prompts: stage.querySelectorAll(rowSelector(to, "prompt")).length,
    responses: stage.querySelectorAll(rowSelector(to, "response")).length,
    old:
      from !== undefined &&
      stage.querySelector(`${rowSelector(from, "prompt")}, ${rowSelector(from, "response")}`) !==
        null,
    placeholders: stage.querySelectorAll(PLACEHOLDER).length,
    codeBlocks: blocks.length,
    unhighlighted: count(blocks, (block) => block.querySelector(":scope > span") === null),
    missingCode: stage.querySelectorAll(EMPTY_CODE).length,
    scroll:
      viewport === null
        ? undefined
        : {
            top: viewport.scrollTop,
            height: viewport.scrollHeight,
            client: viewport.clientHeight,
            fromEnd: viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop,
          },
    rows: rowsInFrame(stage, to, follow),
  };
}

const RESPONSE_ROW = '[data-row-key^="response:"]';

const ANY_ROW = "[data-row-key]";

function rowsIn(nodes: NodeList, selector: string): readonly string[] {
  return [...nodes].flatMap((node) =>
    node instanceof Element
      ? [...(node.matches(selector) ? [node] : []), ...node.querySelectorAll(selector)].map(
          (row) => row.getAttribute("data-row-key") ?? "",
        )
      : [],
  );
}

function count<T>(items: readonly T[], test: (item: T) => boolean): number {
  return items.reduce((total, item) => (test(item) ? total + 1 : total), 0);
}

function code(sample: Sample): string {
  if (sample.skeleton) return "S";

  if (sample.prompts + sample.responses === 0) {
    if (sample.skeletonInDom) return "H";

    return sample.old ? "O" : "E";
  }

  if (sample.placeholders > 0) return "P";

  return sample.rows.allTurns ? "R" : "r";
}

function range(samples: readonly Sample[]): Visit["scroll"]["rangeAfterFirstRows"] {
  const scrolls = samples.flatMap((sample) => (sample.scroll === undefined ? [] : [sample.scroll]));

  if (scrolls.length === 0) return null;
  const tops = scrolls.map((scroll) => scroll.top);
  const heights = scrolls.map((scroll) => scroll.height);

  return {
    top: [Math.min(...tops), Math.max(...tops)],
    height: [Math.min(...heights), Math.max(...heights)],
  };
}

const scrollAt = (sample: Sample | undefined): Scroll | null => sample?.scroll ?? null;

function blocking(entry: PerformanceEntry): { readonly blockingMs?: number } {
  return "blockingDuration" in entry && typeof entry.blockingDuration === "number"
    ? { blockingMs: ms(entry.blockingDuration) }
    : {};
}

const SLOW_ENTRIES = ["longtask", "long-animation-frame"] as const;

/** A commit as a DevTools-style hook sees it: which components rendered, and where each update started. */
export interface FiberCommit {
  readonly at: number;
  readonly rendered: number;
  readonly mounted: number;
  readonly unmounted: number;
  readonly traceMs: number;
  readonly originsTotal: number;
  readonly origins: readonly {
    readonly component: string;
    readonly sameProps: boolean;
    readonly changedHooks: readonly string[];
    readonly changedContexts: number;
    readonly where: string;
  }[];
  readonly mounts: readonly {
    readonly component: string;
    readonly components: number;
    readonly where: string;
  }[];
}

/** Every commit after the switch, as the Profilers reported it. */
export interface Commit {
  readonly commitMs: number;
  readonly startMs: number;
  readonly phase: Profiled["phase"];
  readonly actualMs: number;
  readonly screenActualMs: number | null;
  readonly inFlushSync: boolean;
  readonly beforeFirstFrame: boolean;
}

/** A script the long animation frame names, from its `scripts` list. */
export interface FrameScript {
  readonly invokerType: string;
  readonly invoker: string;
  readonly sourceFunctionName: string;
  readonly executionStartMs: number;
  readonly durationMs: number;
  readonly forcedStyleAndLayoutMs: number;
  readonly pauseMs: number;
}

/** The long animation frame the switch ran in, its times relative to the frame's `startTime`. */
export interface SwitchFrame {
  readonly switchAtMs: number;
  readonly durationMs: number;
  readonly blockingMs: number;
  readonly renderStartMs: number;
  readonly styleAndLayoutStartMs: number;
  readonly scriptBeforeRenderMs: number;
  readonly callbacksMs: number;
  readonly styleAndLayoutMs: number;
  readonly scripts: readonly FrameScript[];
}

const TOP_SCRIPTS = 8;

interface ScriptTiming {
  readonly invokerType: string;
  readonly invoker: string;
  readonly sourceFunctionName: string;
  readonly executionStart: number;
  readonly duration: number;
  readonly forcedStyleAndLayoutDuration: number;
  readonly pauseDuration: number;
}

interface AnimationFrameTiming extends PerformanceEntry {
  readonly renderStart: number;
  readonly styleAndLayoutStart: number;
  readonly blockingDuration: number;
  readonly scripts: readonly ScriptTiming[];
}

const longAnimationFrame = (entry: PerformanceEntry): entry is AnimationFrameTiming =>
  entry.entryType === "long-animation-frame" &&
  "renderStart" in entry &&
  "styleAndLayoutStart" in entry &&
  "blockingDuration" in entry &&
  "scripts" in entry;

function switchFrame(entries: readonly PerformanceEntry[], switched: number): SwitchFrame | null {
  const entry = entries
    .filter(longAnimationFrame)
    .find((each) => each.startTime <= switched && switched <= each.startTime + each.duration);

  if (entry === undefined) return null;
  const start = entry.startTime;

  return {
    switchAtMs: ms(switched - start),
    durationMs: ms(entry.duration),
    blockingMs: ms(entry.blockingDuration),
    renderStartMs: ms(entry.renderStart - start),
    styleAndLayoutStartMs: ms(entry.styleAndLayoutStart - start),
    scriptBeforeRenderMs: ms(entry.renderStart - start),
    callbacksMs: ms(entry.styleAndLayoutStart - entry.renderStart),
    styleAndLayoutMs: ms(start + entry.duration - entry.styleAndLayoutStart),
    scripts: entry.scripts
      .map((script) => ({
        invokerType: script.invokerType,
        invoker: script.invoker,
        sourceFunctionName: script.sourceFunctionName,
        executionStartMs: ms(script.executionStart - start),
        durationMs: ms(script.duration),
        forcedStyleAndLayoutMs: ms(script.forcedStyleAndLayoutDuration),
        pauseMs: ms(script.pauseDuration),
      }))
      .toSorted((a, b) => b.durationMs - a.durationMs)
      .slice(0, TOP_SCRIPTS),
  };
}

function commitsAfter(
  reports: readonly Profiled[],
  switched: number,
  rendered: number,
  firstFrame: number,
): readonly Commit[] {
  const byTime = new Map<number, Profiled[]>();

  for (const report of reports) {
    byTime.set(report.commitTime, [...(byTime.get(report.commitTime) ?? []), report]);
  }

  return [...byTime].flatMap(([time, each]) => {
    const window = each.find((report) => report.id === "window");
    const screen = each.find((report) => report.id === "screen");

    return window === undefined
      ? []
      : [
          {
            commitMs: ms(time - switched),
            startMs: ms(window.startTime - switched),
            phase: window.phase,
            actualMs: ms(window.actualDuration),
            screenActualMs: screen === undefined ? null : ms(screen.actualDuration),
            inFlushSync: time <= rendered,
            beforeFirstFrame: time <= firstFrame,
          },
        ];
  });
}

function rowKinds(stage: HTMLElement): Readonly<Record<string, number>> {
  const kinds: Record<string, number> = {};

  for (const row of stage.querySelectorAll(ANY_ROW)) {
    const kind = (row.getAttribute("data-row-key") ?? "").split(":")[0] ?? "";
    kinds[kind] = (kinds[kind] ?? 0) + 1;
  }

  return kinds;
}

const MOVE_PX = 0.5;

function laterFrames(
  after: readonly Sample[],
  firstRows: number,
  switched: number,
): Visit["laterMoves"] {
  const [first, ...rest] = after;
  const moved = (now: number | null, then: number | null | undefined): number | null =>
    now === null || then === null || then === undefined ? null : ms(Math.abs(now - then));

  return rest.map((sample, index) => ({
    frame: firstRows + 1 + index,
    atMs: ms(sample.at - switched),
    fromEnd: sample.scroll === undefined ? null : ms(sample.scroll.fromEnd),
    lastPromptMovedPx: moved(sample.rows.lastPromptTop, first?.rows.lastPromptTop),
    lastAnswerMovedPx: moved(sample.rows.lastAnswerTop, first?.rows.lastAnswerTop),
    turns: sample.rows.turns,
  }));
}

export interface Slow {
  readonly startMs: number;
  readonly durationMs: number;
  readonly blockingMs?: number;
}

const longest = (entries: readonly Slow[] | null): number | null =>
  entries === null || entries.length === 0
    ? null
    : Math.max(...entries.map((entry) => entry.durationMs));

function tally(entries: readonly Served[]): Readonly<Record<string, number>> {
  const requests: Record<string, number> = {};

  for (const entry of entries) {
    const name = `${entry.kind} ${entry.method}`;
    requests[name] = (requests[name] ?? 0) + 1;
  }

  return requests;
}

/** What the transcript showed once the visit settled, read once at the end. */
export interface Final {
  readonly prompts: number;
  readonly responses: number;
  readonly skeletonInDom: boolean;
  readonly noMessagesYet: boolean;
}

/** One switch, from the call that shows the chat until its transcript stops changing. */
export interface Visit {
  readonly to: string;
  readonly from: string | null;
  readonly visit: "mount" | "first" | "revisit";
  readonly answering: Answering["name"];
  readonly settled: boolean;
  readonly frames: number;
  readonly timeline: string;
  readonly skeletonFrames: number;
  readonly skeletonInDomFrames: number;
  readonly skeletonShownMs: number | null;
  readonly skeletonPulse: string | null;
  readonly staleFrames: number;
  readonly emptyFrames: number;
  readonly oldRowsFrames: number;
  readonly oldRowsSeen: boolean;
  readonly firstRowsMs: number | null;
  readonly firstRowsFrame: number | null;
  readonly rowsAtFirstRows: { readonly prompts: number; readonly responses: number } | null;
  readonly placeholderFrames: number;
  readonly placeholdersAtFirstRows: number | null;
  readonly placeholdersGoneMs: number | null;
  readonly settledMs: number;
  readonly mutations: number;
  readonly mutationsAfterFirstRows: number;
  readonly rowsRemovedAfterFirstRows: number;
  readonly responseRowsRemovedAfterFirstRows: readonly string[];
  readonly responseRowsAddedAfterFirstRows: readonly string[];
  readonly lateChanges: readonly { readonly what: string; readonly count: number }[];
  readonly lateChangeKinds: number;
  readonly final: Final;
  readonly scroll: {
    readonly atFirstRows: Scroll | null;
    readonly atSettled: Scroll | null;
    readonly framesItMovedAfterFirstRows: number;
    readonly rangeAfterFirstRows: {
      readonly top: readonly [number, number];
      readonly height: readonly [number, number];
    } | null;
  };
  readonly timing: {
    readonly renderMs: number;
    readonly firstFrameMs: number;
    readonly longestFrameGapMs: number;
    readonly longestTaskMs: number | null;
    readonly longestAnimationFrameMs: number | null;
    readonly longTasks: readonly Slow[] | null;
    readonly longAnimationFrames: readonly Slow[] | null;
  };
  readonly requests: Readonly<Record<string, number>>;
  readonly switchFrame: SwitchFrame | null;
  readonly commits: readonly Commit[];
  readonly fiberCommits: readonly FiberCommit[];
  readonly callbacks: readonly Callback[];
  readonly switchedFromTask: boolean;
  readonly taskEndMs: number | null;
  readonly nodesAtFirstRows: number | null;
  readonly turnsInFirstFrame: number | null;
  readonly allTurnsMs: number | null;
  readonly allTurnsFrame: number | null;
  readonly firstRowsFrameRows: RowsInFrame | null;
  readonly firstRowsFromEnd: number | null;
  readonly laterMoves: readonly {
    readonly frame: number;
    readonly atMs: number;
    readonly fromEnd: number | null;
    readonly lastPromptMovedPx: number | null;
    readonly lastAnswerMovedPx: number | null;
    readonly turns: number;
  }[];
  readonly laterMaxFromEnd: number | null;
  readonly maxFirstRowTop: number | null;
  readonly laterMaxLastPromptMovedPx: number | null;
  readonly laterMaxLastAnswerMovedPx: number | null;
  readonly settledTurnOrder: readonly string[];
  readonly settledInOrder: boolean;
  readonly reopened: {
    readonly left: LeftReading;
    readonly firstFrameOffset: number | null;
  } | null;
  readonly rowKindsAtFirstRows: Readonly<Record<string, number>> | null;
  readonly answersAfterSwitch: number;
  readonly answersBeforeFirstRows: number | null;
  /** Whether the highlight module was loaded when the switch began. */
  readonly highlightLoaded: boolean;
  readonly codeBlocksAtFirstRows: number | null;
  readonly unhighlightedAtFirstRows: number | null;
  /** Frames with rows that show a code block unhighlighted though the module was loaded at the switch. */
  readonly unhighlightedFramesWhileLoaded: number;
  /** Frames from the first with rows on that hold a code block's place with no code block in it. */
  readonly missingCodeFrames: number;
}

interface Switch {
  readonly stage: HTMLElement;
  readonly sentinel: Element;
  readonly server: FakeServer;
  readonly change: () => void;
  readonly to: Chat;
  readonly from: Chat | undefined;
  readonly visit: Visit["visit"];
  readonly answering: Answering;
  readonly fibers: readonly FiberCommit[] | undefined;
  readonly callbacks: readonly Callback[] | undefined;
  readonly fromTask: boolean;
  readonly left: LeftReading | undefined;
}

async function measure({
  stage,
  sentinel,
  server,
  change,
  to,
  from,
  visit,
  answering,
  fibers,
  callbacks,
  fromTask,
  left,
}: Switch): Promise<Visit> {
  let mutations = 0;
  let late = 0;
  let lastMutation = performance.now();
  let rowsShown = false;
  let rowsRemoved = 0;
  const responsesRemoved: string[] = [];
  const responsesAdded: string[] = [];
  const lateKinds = new Map<string, number>();
  const observer = new MutationObserver((records) => {
    lastMutation = performance.now();
    mutations += records.length;
    if (allTurnsAt === undefined && turnOrder(stage, to).length === to.snapshot.turns.length) {
      allTurnsAt = lastMutation;
    }

    if (!rowsShown) return;
    late += records.length;

    for (const record of records) {
      const what = describe(record);
      lateKinds.set(what, (lateKinds.get(what) ?? 0) + 1);
      if (record.type !== "childList") continue;
      rowsRemoved += rowsIn(record.removedNodes, ANY_ROW).length;
      responsesRemoved.push(...rowsIn(record.removedNodes, RESPONSE_ROW).map(shape));
      responsesAdded.push(...rowsIn(record.addedNodes, RESPONSE_ROW).map(shape));
    }
  });
  const served = server.log.length;
  const answered = server.answers.length;
  const tasks: Slow[] = [];
  const frames: Slow[] = [];
  const loafs: PerformanceEntry[] = [];
  const profiledFrom = profiled.length;
  const fibersFrom = fibers?.length ?? 0;
  const callbacksFrom = callbacks?.length ?? 0;
  let taskEnd: number | undefined;
  let allTurnsAt: number | undefined;
  const follow = left?.row?.key;
  let switched = performance.now();
  const slow = (entry: PerformanceEntry): Slow => ({
    startMs: ms(entry.startTime - switched),
    durationMs: ms(entry.duration),
    ...blocking(entry),
  });
  const taskObserver = new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      (entry.entryType === "longtask" ? tasks : frames).push(slow(entry));
      if (entry.entryType === "long-animation-frame") loafs.push(entry);
    }
  });
  const kinds = PerformanceObserver.supportedEntryTypes;

  for (const type of SLOW_ENTRIES) if (kinds.includes(type)) taskObserver.observe({ type });
  observer.observe(stage, {
    subtree: true,
    childList: true,
    attributes: true,
    characterData: true,
  });

  if (fromTask) await nextTask();
  const loaded = renderToStaticMarkup(<HighlightProbe />).includes("loaded");
  switched = performance.now();
  flushSync(change);
  const rendered = performance.now();

  void nextTask().then(() => {
    taskEnd = performance.now();
  });

  const samples: Sample[] = [];
  let firstRows: number | undefined;
  let answersBeforeFirstRows: number | undefined;
  let nodesAtFirstRows: number | undefined;
  let kindsAtFirstRows: Readonly<Record<string, number>> | undefined;
  let settled = false;

  for (;;) {
    const sample = await frame(sentinel, () => read(stage, to, from, follow));
    samples.push(sample);

    if (firstRows === undefined && sample.prompts + sample.responses > 0) {
      firstRows = samples.length - 1;
      answersBeforeFirstRows = server.answers.length - answered;
      nodesAtFirstRows = stage.getElementsByTagName("*").length;
      kindsAtFirstRows = rowKinds(stage);
      rowsShown = true;
    }

    if (
      firstRows !== undefined &&
      !sample.skeletonInDom &&
      sample.placeholders === 0 &&
      sample.at - lastMutation >= QUIET_MS
    ) {
      settled = true;
      break;
    }

    if (sample.at - switched > GIVE_UP_MS) break;
  }

  observer.disconnect();
  taskObserver.disconnect();

  const shown = firstRows === undefined ? undefined : samples[firstRows];
  const after = firstRows === undefined ? [] : samples.slice(firstRows);
  const later = laterFrames(after, firstRows ?? 0, switched);
  const order = turnOrder(stage, to);
  const allShown = samples.findIndex((sample) => sample.rows.allTurns);
  const cleared = after.find((sample) => sample.placeholders === 0);
  const firstShown = samples.find((sample) => sample.skeleton);
  const gaps = samples.map((sample, index) => sample.at - (samples[index - 1]?.at ?? switched));
  const moved = after.filter((sample, index) => {
    const before = after[index - 1]?.scroll;

    return (
      index > 0 && (sample.scroll?.top !== before?.top || sample.scroll?.height !== before?.height)
    );
  }).length;
  const asked = server.log.slice(served);
  const longTasks = kinds.includes("longtask") ? tasks : null;
  const longAnimationFrames = kinds.includes("long-animation-frame") ? frames : null;

  return {
    to: to.id,
    from: from?.id ?? null,
    visit,
    answering: answering.name,
    settled,
    frames: samples.length,
    timeline: samples.map(code).join("").slice(0, TIMELINE),
    skeletonFrames: count(samples, (sample) => sample.skeleton),
    skeletonInDomFrames: count(samples, (sample) => sample.skeletonInDom),
    skeletonShownMs: firstShown === undefined ? null : ms(firstShown.at - switched),
    skeletonPulse: firstShown?.pulse ?? null,
    staleFrames: count(samples, (sample) => sample.prompts + sample.responses === 0),
    emptyFrames: count(
      samples,
      (sample) => !sample.skeleton && sample.prompts + sample.responses === 0 && !sample.old,
    ),
    oldRowsFrames: count(samples, (sample) => sample.old),
    oldRowsSeen: samples.some((sample) => sample.old),
    firstRowsMs: shown === undefined ? null : ms(shown.at - switched),
    firstRowsFrame: firstRows ?? null,
    rowsAtFirstRows:
      shown === undefined ? null : { prompts: shown.prompts, responses: shown.responses },
    placeholderFrames: count(samples, (sample) => sample.placeholders > 0),
    placeholdersAtFirstRows: shown?.placeholders ?? null,
    placeholdersGoneMs: cleared === undefined ? null : ms(cleared.at - switched),
    settledMs: ms(lastMutation - switched),
    mutations,
    mutationsAfterFirstRows: late,
    rowsRemovedAfterFirstRows: rowsRemoved,
    responseRowsRemovedAfterFirstRows: responsesRemoved,
    responseRowsAddedAfterFirstRows: responsesAdded,
    lateChanges: [...lateKinds]
      .toSorted((a, b) => b[1] - a[1])
      .slice(0, LATE_KINDS)
      .map(([what, times]) => ({ what, count: times })),
    lateChangeKinds: lateKinds.size,
    final: {
      prompts: stage.querySelectorAll(rowSelector(to, "prompt")).length,
      responses: stage.querySelectorAll(rowSelector(to, "response")).length,
      skeletonInDom: stage.querySelector(SKELETON) !== null,
      noMessagesYet: stage.textContent.includes("No messages yet."),
    },
    scroll: {
      atFirstRows: scrollAt(shown),
      atSettled: scrollAt(samples.at(-1)),
      framesItMovedAfterFirstRows: moved,
      rangeAfterFirstRows: range(after),
    },
    timing: {
      renderMs: ms(rendered - switched),
      firstFrameMs: ms((samples[0]?.at ?? rendered) - switched),
      longestFrameGapMs: ms(Math.max(...gaps)),
      longestTaskMs: longest(longTasks),
      longestAnimationFrameMs: longest(longAnimationFrames),
      longTasks,
      longAnimationFrames,
    },
    requests: tally(asked),
    switchFrame: switchFrame(loafs, switched),
    commits: commitsAfter(
      profiled.slice(profiledFrom),
      switched,
      rendered,
      samples[0]?.at ?? rendered,
    ),
    fiberCommits: (fibers?.slice(fibersFrom) ?? []).map((each) => ({
      ...each,
      at: ms(each.at - switched),
    })),
    callbacks: (callbacks?.slice(callbacksFrom) ?? []).map((each) => ({
      ...each,
      at: ms(each.at - switched),
    })),
    switchedFromTask: fromTask,
    taskEndMs: taskEnd === undefined ? null : ms(taskEnd - switched),
    nodesAtFirstRows: nodesAtFirstRows ?? null,
    turnsInFirstFrame: shown?.rows.turns ?? null,
    allTurnsMs: allTurnsAt === undefined ? null : ms(allTurnsAt - switched),
    allTurnsFrame: allShown < 0 ? null : allShown,
    firstRowsFrameRows: shown?.rows ?? null,
    firstRowsFromEnd: shown?.scroll === undefined ? null : ms(shown.scroll.fromEnd),
    laterMoves: later.filter(
      (move) =>
        move.fromEnd !== 0 ||
        move.lastPromptMovedPx === null ||
        move.lastPromptMovedPx > MOVE_PX ||
        move.lastAnswerMovedPx === null ||
        move.lastAnswerMovedPx > MOVE_PX,
    ),
    laterMaxFromEnd: largest(later.map((move) => move.fromEnd)),
    maxFirstRowTop: largest(
      after.map((sample) =>
        sample.rows.firstRowTop === null ? null : ms(sample.rows.firstRowTop),
      ),
    ),
    laterMaxLastPromptMovedPx: largest(later.map((move) => move.lastPromptMovedPx)),
    laterMaxLastAnswerMovedPx: largest(later.map((move) => move.lastAnswerMovedPx)),
    settledTurnOrder: order,
    settledInOrder: order.join(" ") === to.snapshot.turns.map((turn) => turn.id).join(" "),
    reopened: left === undefined ? null : { left, firstFrameOffset: shown?.rows.followTop ?? null },
    rowKindsAtFirstRows: kindsAtFirstRows ?? null,
    answersAfterSwitch: server.answers.length - answered,
    answersBeforeFirstRows: answersBeforeFirstRows ?? null,
    highlightLoaded: loaded,
    codeBlocksAtFirstRows: shown?.codeBlocks ?? null,
    unhighlightedAtFirstRows: shown?.unhighlighted ?? null,
    unhighlightedFramesWhileLoaded: loaded ? count(after, (sample) => sample.unhighlighted > 0) : 0,
    missingCodeFrames: count(after, (sample) => sample.missingCode > 0),
  };
}

export async function idleFrameMs(sentinel: Element): Promise<number> {
  const times: number[] = [];

  for (let index = 0; index < 31; index += 1) {
    times.push(await frame(sentinel, () => performance.now()));
  }
  const gaps = times
    .slice(1)
    .map((time, index) => time - (times[index] ?? time))
    .toSorted((a, b) => a - b);

  return ms(gaps[Math.floor(gaps.length / 2)] ?? 0);
}

export type { Callback } from "./chat-switch-timing.ts";

/** Which switches a run makes and how the server answers them. */
export type Scenario = "switches" | "slow-cold" | "reading" | "short" | "reconnect";

/** What a fixture builds its React root with: `react-dom/client`, or `react-dom/profiling` to hear Profilers. */
export type Mount = (container: Element) => {
  readonly render: (node: ReactNode) => void;
  readonly unmount: () => void;
};

/** A chat mounted, then switched to the next ones in turn. */
export interface Run {
  readonly scenario: string;
  readonly delayMs: number;
  readonly mount: Visit;
  readonly switches: readonly Visit[];
  readonly unserved: readonly string[];
}

export interface Step {
  readonly to: Chat;
  readonly answering?: Answering;
  /** Before this switch, scroll the chat on screen up to its middle, so the reader leaves it partway through. */
  readonly leaveReading?: boolean;
}

export function host(): HTMLElement {
  const element = document.createElement("div");
  Object.assign(element.style, { position: "fixed", inset: "0", display: "flex" });
  document.body.append(element);

  return element;
}

/** A chat mounted on a fresh fake server, then switched to each step's chat in turn. */
export interface Plan {
  readonly name: string;
  readonly sentinel: Element;
  readonly delay: number;
  readonly first: Chat;
  readonly steps: readonly Step[];
  readonly mount: Mount;
  readonly fibers?: readonly FiberCommit[];
  readonly callbacks?: readonly Callback[];
  readonly fromTask?: boolean;
}

/** Runs a {@link Plan}, measuring each visit until its transcript settles, then unmounts. */
export async function scenario({
  name,
  sentinel,
  delay,
  first,
  steps,
  mount: createRoot,
  fibers,
  callbacks,
  fromTask = false,
}: Plan): Promise<Run> {
  const server = fakeServer([first, ...steps.map((step) => step.to)], delay);
  const stage = host();
  const root = createRoot(stage);
  const show = (shown: Chat) => () =>
    root.render(<Window connection={server.connection} chatId={shown.id} />);
  const seen = new Set<IdChat>([first.id]);
  const base = { stage, sentinel, server, fibers, callbacks, fromTask };
  const leftReading = new Map<IdChat, LeftReading>();

  try {
    const mount = await measure({
      ...base,
      change: show(first),
      to: first,
      from: undefined,
      visit: "mount",
      answering: NORMAL,
      left: undefined,
    });
    const switches: Visit[] = [];
    let from = first;

    for (const { to, answering = NORMAL, leaveReading = false } of steps) {
      const visit = seen.has(to.id) ? "revisit" : "first";
      seen.add(to.id);
      server.answer(answering);

      if (leaveReading) leftReading.set(from.id, await scrollToMiddle(stage));
      const left = leftReading.get(to.id);

      leftReading.delete(to.id);
      switches.push(await measure({ ...base, change: show(to), to, from, visit, answering, left }));
      from = to;
    }

    return {
      scenario: name,
      delayMs: delay,
      mount,
      switches,
      unserved: [...server.unserved].toSorted(),
    };
  } finally {
    flushSync(() => root.unmount());
    stage.remove();
  }
}

/** The page a fixture measures in: light mode, console errors kept, and the 1px box each frame is sampled on. */
export interface Page {
  readonly sentinel: Element;
  readonly errors: readonly string[];
  readonly window: {
    readonly width: number;
    readonly height: number;
    readonly devicePixelRatio: number;
    readonly reducedMotion: boolean;
    readonly frameMs: number;
  };
}

export async function openPage(): Promise<Page> {
  applyDisplayMode("light");
  const errors: string[] = [];
  const error = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    errors.push(args.map(String).join(" ").slice(0, 300));
    error(...args);
  };
  window.addEventListener("unhandledrejection", (event) => {
    const reason: unknown = event.reason;
    errors.push(reason instanceof Error ? (reason.stack ?? reason.message) : String(reason));
  });

  const sentinel = document.createElement("div");
  Object.assign(sentinel.style, {
    position: "fixed",
    top: "0",
    left: "0",
    width: "1px",
    height: "1px",
    pointerEvents: "none",
  });
  document.body.append(sentinel);

  return {
    sentinel,
    errors,
    window: {
      width: window.innerWidth,
      height: window.innerHeight,
      devicePixelRatio: window.devicePixelRatio,
      reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
      frameMs: await idleFrameMs(sentinel),
    },
  };
}
