import { beforeAll, describe, expect, test } from "vitest";
import { testRenderer } from "../../test/renderer.ts";
import type { Report, Run, Scenario, Visit } from "./chat-switch.browser-test.tsx";
import { TURNS } from "./chat-switch-server.ts";

const DELAYS = [0, 10] as const;
const SKELETON_SHOWN_AFTER_MS = 200;
const MEASURE_MS = 180_000;
const REOPENED_WITHIN_PX = 1;

type Motion = "reduce" | "no-preference";

function summary(run: Run, visit: Visit): Readonly<Record<string, unknown>> {
  return {
    scenario: run.scenario,
    delayMs: run.delayMs,
    visit: visit.visit,
    to: visit.to,
    reopened: visit.reopened !== null,
    firstRowsMs: visit.firstRowsMs,
    firstRowsFrame: visit.firstRowsFrame,
    skeletonFrames: visit.skeletonFrames,
    flushSyncMs: visit.timing.renderMs,
    longestTaskMs: visit.timing.longTasks === null ? "unsupported" : visit.timing.longestTaskMs,
    turnsInFirstFrame: visit.turnsInFirstFrame,
    allTurnsMs: visit.allTurnsMs,
    settledMs: visit.settledMs,
    taskEndMs: visit.taskEndMs,
    requests: visit.requests,
    highlightLoaded: visit.highlightLoaded,
    codeBlocksAtFirstRows: visit.codeBlocksAtFirstRows,
    unhighlightedAtFirstRows: visit.unhighlightedAtFirstRows,
    unhighlightedFramesWhileLoaded: visit.unhighlightedFramesWhileLoaded,
    missingCodeFrames: visit.missingCodeFrames,
    laterMaxLastPromptMovedPx: visit.laterMaxLastPromptMovedPx,
    laterMaxLastAnswerMovedPx: visit.laterMaxLastAnswerMovedPx,
    timeline: visit.timeline.slice(0, 40),
  };
}

async function measure(motion: Motion): Promise<Report> {
  const output = await testRenderer(
    new URL("./chat-switch.browser-test.tsx", import.meta.url),
    motion,
  );

  expect(output.startsWith("{"), output).toBe(true);
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- The fixture writes this JSON from a Report.
  const report = JSON.parse(output) as Report;
  const visits = report.runs.flatMap((run) =>
    [run.mount, ...run.switches].map((visit) => summary(run, visit)),
  );

  console.log(`chat-switch summary ${motion} ${JSON.stringify(visits)}`);
  if (process.env.CHAT_SWITCH_REPORT !== undefined) {
    console.log(`prefers-reduced-motion: ${motion}\n${JSON.stringify(report, null, 2)}`);
  }

  return report;
}

function findRun(report: Report, scenario: Scenario, delay: number): Run {
  const found = report.runs.find((run) => run.scenario === scenario && run.delayMs === delay);

  if (found === undefined) throw new Error(`No ${scenario} run at ${String(delay)} ms`);

  return found;
}

const where = (run: Run, visit: Visit): string =>
  `${run.scenario} at ${String(run.delayMs)} ms, ${visit.visit} ${visit.to}, answers ${visit.answering}, timeline ${visit.timeline}`;

const visits = (run: Run): readonly Visit[] => [run.mount, ...run.switches];

const SETTLED = { prompts: TURNS, responses: TURNS, skeletonInDom: false, noMessagesYet: false };

const turnIds = (visit: Visit): readonly string[] =>
  Array.from(
    { length: TURNS },
    (_, index) => `${visit.to.replace(/^chat_/u, "turn_")}_${String(index)}`,
  );

function expectOneRead(run: Run, visit: Visit): void {
  const at = where(run, visit);
  const revisit = visit.visit === "revisit";

  expect
    .soft(
      visit.requests["watch turns.watch"] ?? 0,
      `${at}: turns.watch requests that read the chat whole; a revisit shows the snapshot the feed pool parked, so one here means the pool dropped it`,
    )
    .toBe(revisit ? 0 : 1);
  expect
    .soft(
      visit.requests["watch turns.watch after"] ?? 0,
      `${at}: turns.watch requests after a sequence, which only the chat left makes as it parks`,
    )
    .toBe(visit.visit === "mount" ? 0 : 1);
  expect
    .soft(
      Object.keys(visit.requests).filter((name) => / work\./u.test(name)),
      `${at}: step reads`,
    )
    .toEqual([]);
}

function expectSettledWhole(run: Run, visit: Visit): void {
  const at = where(run, visit);

  expect.soft(visit.settled, `${at}: settled`).toBe(true);
  expect
    .soft(visit.responseRowsRemovedAfterFirstRows, `${at}: answer rows removed after first rows`)
    .toEqual([]);
  expect.soft(visit.final, `${at}: transcript once settled`).toEqual(SETTLED);
  expect.soft(visit.settledTurnOrder, `${at}: turn sections once settled`).toEqual(turnIds(visit));
}

function expectNoLoadingRows(run: Run, visit: Visit): void {
  const at = where(run, visit);

  expect.soft(visit.skeletonFrames, `${at}: frames with the skeleton visible`).toBe(0);
  expect.soft(visit.placeholderFrames, `${at}: frames with a steps placeholder`).toBe(0);
}

type Covered = (rows: NonNullable<Visit["firstRowsFrameRows"]>) => boolean;

const reachesTop: Covered = (rows) => (rows.firstRowTop ?? 1) <= 0;

const reachesTopOrWhole: Covered = (rows) => rows.allTurns || reachesTop(rows);

function expectOpensAtEnd(run: Run, visit: Visit, covered: Covered): void {
  const at = where(run, visit);
  const rows = visit.firstRowsFrameRows;

  if (visit.visit === "revisit") {
    expect
      .soft(visit.firstRowsFrame, `${at}: a revisit draws its rows in the switch's first frame`)
      .toBe(0);
  }

  expectNoLoadingRows(run, visit);
  expect.soft(visit.firstRowsFromEnd, `${at}: first frame's distance from the end`).toBe(0);
  expect.soft(rows?.lastPromptTop ?? null, `${at}: first frame's last prompt`).not.toBeNull();
  expect.soft(rows?.lastAnswerTop ?? null, `${at}: first frame's last answer`).not.toBeNull();
  expect
    .soft(
      rows !== null && covered(rows),
      `${at}: first frame has no blank band above its rows (first row at ${String(rows?.firstRowTop)} px, ${String(rows?.turns)} turns)`,
    )
    .toBe(true);
  expect
    .soft(
      visit.laterMoves,
      `${at}: later frames off the end, or with the last prompt or answer moved more than 0.5 px`,
    )
    .toEqual([]);
  expectSettledWhole(run, visit);
  expectOneRead(run, visit);
}

function expectSkeletonShownLate(run: Run, visit: Visit): void {
  const at = where(run, visit);

  expect.soft(visit.skeletonFrames, `${at}: frames with the skeleton visible`).toBeGreaterThan(0);
  expect
    .soft(visit.skeletonShownMs, `${at}: ms from the switch to the skeleton's first visible frame`)
    .toBeGreaterThanOrEqual(SKELETON_SHOWN_AFTER_MS);
  expect.soft(visit.placeholderFrames, `${at}: frames with a steps placeholder`).toBe(0);
  expect.soft(visit.firstRowsFromEnd, `${at}: first frame's distance from the end`).toBe(0);
  expectSettledWhole(run, visit);
  expectOneRead(run, visit);
}

describe("switching chats, from the switch until the transcript settles", () => {
  let report: Report | undefined;

  const measured = (): Report => {
    if (report === undefined) throw new Error("The measurement did not run");

    return report;
  };

  beforeAll(async () => {
    report = await measure("no-preference");
  }, MEASURE_MS);

  test.for(DELAYS)(
    "a first visit and a revisit each open at the end with the last rows, in one read, and mounting the rest moves nothing (%i ms)",
    (delay) => {
      const run = findRun(measured(), "switches", delay);

      expect(run.switches.map((visit) => visit.visit)).toEqual(["first", "revisit", "revisit"]);
      for (const visit of visits(run)) expectOpensAtEnd(run, visit, reachesTop);
    },
  );

  test.for(DELAYS)(
    "a chat left while reading opens whole, with the row it was left at where it was (%i ms)",
    (delay) => {
      const run = findRun(measured(), "reading", delay);
      const reopened = run.switches.filter((visit) => visit.reopened !== null);

      expect(reopened).toHaveLength(1);
      for (const visit of visits(run)) {
        if (visit.reopened === null) {
          expectOpensAtEnd(run, visit, reachesTop);
          continue;
        }
        const at = where(run, visit);
        const left = visit.reopened.left;
        const offset = visit.reopened.firstFrameOffset;

        expect.soft(left.fromEnd, `${at}: distance from the end when left`).toBeGreaterThan(0);
        expect.soft(left.row, `${at}: the row at the top when left`).toBeDefined();
        expectNoLoadingRows(run, visit);
        expect.soft(visit.turnsInFirstFrame, `${at}: turns in the first frame`).toBe(TURNS);
        expect
          .soft(
            offset === null ? null : Math.abs(offset - (left.row?.offset ?? Number.NaN)),
            `${at}: px the row ${left.row?.key ?? "?"} moved from ${String(left.row?.offset)} (first frame ${String(offset)})`,
          )
          .toBeLessThanOrEqual(REOPENED_WITHIN_PX);
        expectSettledWhole(run, visit);
        expectOneRead(run, visit);
      }
    },
  );

  test.for(DELAYS)(
    "a chat of short turns opens at its end with the viewport covered or every turn shown (%i ms)",
    (delay) => {
      const run = findRun(measured(), "short", delay);

      expect(run.switches.map((visit) => visit.visit)).toEqual(["first", "revisit", "revisit"]);
      for (const visit of visits(run)) expectOpensAtEnd(run, visit, reachesTopOrWhole);
    },
  );

  test.for(DELAYS)(
    "a cold visit whose turns take 400 ms shows the skeleton, not before 200 ms (%i ms)",
    (delay) => {
      const run = findRun(measured(), "slow-cold", delay);
      const [visit] = run.switches;

      if (visit === undefined) throw new Error("The slow cold run made no switch");
      expect(visit.answering).toBe("turns after 400 ms");
      expectOpensAtEnd(run, run.mount, reachesTop);
      expectSkeletonShownLate(run, visit);
    },
  );

  test.for(DELAYS)(
    "a chat revisited while new reads wait 400 ms, as during a reconnect, opens from its warm watch with no skeleton (%i ms)",
    (delay) => {
      const run = findRun(measured(), "reconnect", delay);
      const [, revisit] = run.switches;

      if (revisit === undefined) throw new Error("The reconnect run made no revisit");
      expect(revisit.answering).toBe("turns after 400 ms");
      for (const visit of visits(run)) expectOpensAtEnd(run, visit, reachesTop);
    },
  );
});

describe("switching chats with reduced motion", () => {
  test(
    "a cold visit whose turns take 400 ms still shows the skeleton after 200 ms, without the pulse",
    { timeout: MEASURE_MS },
    async () => {
      const report = await measure("reduce");

      expect(report.window.reducedMotion).toBe(true);
      for (const delay of DELAYS) {
        const run = findRun(report, "slow-cold", delay);
        const [visit] = run.switches;

        if (visit === undefined) throw new Error("The slow cold run made no switch");
        expectSkeletonShownLate(run, visit);
        expect.soft(visit.skeletonPulse, `${where(run, visit)}: pulse`).toMatch(/ 0s$/u);
      }
    },
  );
});
