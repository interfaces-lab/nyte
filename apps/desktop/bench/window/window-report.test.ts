import { expect, test } from "vitest";
import { revealFrames, revealTiming, spread, streamLag } from "./window-report.ts";
import type { FrameView, Part, ProbeData, ProbeFrame, WindowRecord } from "./window-report.ts";

const record: WindowRecord = {
  id: 1,
  prefix: "cold-01",
  created: 1000,
  events: [
    { name: "ready-to-show", at: 1120 },
    { name: "window-ready", at: 1150 },
    { name: "show", at: 1200 },
  ],
  shots: [],
};

function probe(overrides: Partial<ProbeData>): ProbeData {
  return {
    start: 1050,
    gate: null,
    frames: [],
    url: "http://127.0.0.1/",
    visibility: [],
    firsts: {},
    words: [],
    reveals: [],
    now: 2000,
    ...overrides,
  };
}

function view(at: number, word: number, distanceFromEnd: number): FrameView {
  return {
    at,
    visibility: "visible",
    word,
    sidebarRows: 1,
    transcriptRows: 1,
    distanceFromEnd,
    scrollTop: 0,
  };
}

test("a window that shows before its parts are painted is not ready for the time between", () => {
  const timing = revealTiming(
    record,
    probe({
      firsts: {
        sidebar: { inPage: 1250, frame: 1260, painted: 1262 },
        transcript: { inPage: 1180, frame: 1190, painted: 1300 },
      },
    }),
    ["sidebar", "transcript"],
  );

  expect(timing).toEqual({
    createdToShowMs: 200,
    createdToWindowReadyMs: 150,
    createdToReadyMs: 300,
    readyToShowToWindowReadyMs: 30,
    shownNotReadyMs: 100,
    missingAtShow: ["sidebar"],
    gateToReadyMs: null,
    gateToHandOverMs: null,
    readyToShowToGateMs: null,
    splash: false,
    splashMs: null,
    emptyFrames: 0,
  });
});

test("a window whose parts were painted before it showed was ready, and a part that never came has no time", () => {
  const ready = revealTiming(
    record,
    probe({ firsts: { files: { inPage: 1100, frame: 1110, painted: 1112 } } }),
    ["files"],
  );
  const never = revealTiming(record, probe({}), ["files"]);

  expect(ready?.shownNotReadyMs).toBe(0);
  expect(ready?.missingAtShow).toEqual([]);
  expect(never?.shownNotReadyMs).toBeNull();
  expect(never?.missingAtShow).toEqual(["files"]);
});

test("each word's lag runs from when it was sent to when the page first held it or a later one", () => {
  const sent = [
    { at: 100, word: 4 },
    { at: 150, word: 8 },
    { at: 200, word: 12 },
  ];
  const words = [
    { at: 103, word: 4, visibility: "visible" as const },
    { at: 210, word: 12, visibility: "hidden" as const },
  ];

  expect(streamLag(sent, words, 100, 201, 300)).toEqual(spread([3, 60, 10]));
  expect(streamLag([{ at: 250, word: 16 }], words, 0, 300, 400).max).toBe(150);
});

test("the frames after a reveal say how far behind the first was and when it reached the end", () => {
  const sent = [
    { at: 990, word: 20 },
    { at: 1010, word: 24 },
  ];
  const frames = revealFrames(
    {
      label: "visible",
      asked: 1000,
      frames: [
        { pre: view(1004, 20, 300), post: view(1005, 20, 300) },
        { pre: view(1020, 24, 0), post: view(1021, 24, 0) },
      ],
    },
    sent,
    1000,
  );

  expect(frames.firstFrameMs).toBe(4);
  expect(frames.firstFrameWordsBehind).toBe(0);
  expect(frames.firstFrameDistanceFromEnd).toBe(300);
  expect(frames.scrolledToEndAtFrame).toBe(2);
});

function frame(
  at: number,
  splash: ProbeFrame["splash"],
  parts: Partial<Record<Part, boolean>>,
): ProbeFrame {
  return { at, splash, sidebar: false, transcript: false, composer: false, files: false, ...parts };
}

test("a window that showed the splash counts it from the show to the hand-over, and no frame under it as empty", () => {
  const timing = revealTiming(
    record,
    probe({
      gate: 1100,
      firsts: { sidebar: { inPage: 1500, frame: 1510, painted: 1512 } },
      frames: [
        frame(1190, "hold", {}),
        frame(1210, "shown", {}),
        frame(1510, "shown", { sidebar: true }),
        frame(1530, "leaving", { sidebar: true }),
        frame(1700, null, { sidebar: true }),
      ],
    }),
    ["sidebar"],
  );

  expect(timing).toMatchObject({
    gateToReadyMs: 412,
    gateToHandOverMs: 430,
    readyToShowToGateMs: -20,
    splash: true,
    splashMs: 330,
    emptyFrames: 0,
  });
});

test("a frame on screen without the splash that lacks a part is empty", () => {
  const timing = revealTiming(
    record,
    probe({
      frames: [frame(1210, null, { sidebar: false }), frame(1230, null, { sidebar: true })],
    }),
    ["sidebar"],
  );

  expect(timing).toMatchObject({ splash: false, splashMs: null, emptyFrames: 1 });
});
