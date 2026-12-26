import { expect, test } from "vitest";
import { launchTimeline, summarizeLaunches } from "./launch-timeline.ts";
import type { LaunchSeen } from "./launch-timeline.ts";
import type { ProbeFrame } from "./window-report.ts";

const spawned = Date.parse("2026-12-25T19:00:00.000Z");

function frame(ms: number, splash: ProbeFrame["splash"]): ProbeFrame {
  return {
    at: spawned + ms,
    splash,
    sidebar: true,
    transcript: true,
    composer: true,
    files: false,
  };
}

function seen(frames: readonly ProbeFrame[]): LaunchSeen {
  return {
    spawned,
    marks: {
      script: spawned + 100,
      children: [
        {
          command: "/app/nyte server start --home /h",
          started: spawned + 120,
          ended: spawned + 180,
        },
      ],
    },
    record: {
      id: 1,
      prefix: "launch-01",
      created: spawned + 200,
      events: [{ name: "show", at: spawned + 400 }],
      shots: [],
    },
    probe: {
      start: spawned + 250,
      gate: spawned + 300,
      frames,
      url: "",
      visibility: [],
      firsts: {},
      words: [],
      reveals: [],
      now: spawned + 2000,
    },
    frames: [
      [spawned + 310, 1, 7, "chats.watch"],
      [spawned + 320, 3, 7],
      [spawned + 330, 9, 7],
    ],
    log: [
      'time=2026-12-25T18:00:00.000Z level=INFO msg="opened the store" took=9ms',
      'time=2026-12-25T19:00:00.150Z level=INFO msg="opened the store" took=9ms',
    ].join("\n"),
  };
}

test("a launch's steps share one clock, and an earlier launch's log lines are left out", () => {
  expect(launchTimeline(seen([frame(390, "hold"), frame(410, null)]))).toEqual({
    "main script": 100,
    "nyte server start begins": 120,
    "nyte server start ends": 180,
    "store open": 150,
    "window created": 200,
    "page starts": 250,
    "page script starts": 300,
    "chats.watch answers": 320,
    "window shown": 400,
    "content on screen": 400,
  });
});

test("content behind a splash is on screen once the splash has faded out", () => {
  const steps = launchTimeline(
    seen([frame(410, "shown"), frame(700, "leaving"), frame(860, null)]),
  );

  expect(steps).toMatchObject({
    "splash shown": 400,
    "splash gone": 860,
    "content on screen": 860,
  });
  expect(summarizeLaunches([{ steps, emptyFrames: 0 }])).toMatchObject({
    launches: 1,
    splashes: 1,
    pageToContentMs: { median: 610 },
  });
});
