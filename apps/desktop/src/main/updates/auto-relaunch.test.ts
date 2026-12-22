import { expect, test } from "vitest";
import { autoRelaunch, relaunchBlocker, RETRY_MS, SETTLE_MS } from "./auto-relaunch.ts";
import type { RelaunchBlocker, RelaunchProbe } from "./auto-relaunch.ts";

const CLEAR: RelaunchProbe = {
  enabled: true,
  ready: true,
  active: false,
  visible: false,
  locked: false,
  codeWindow: false,
  chatWindows: 1,
  unsaved: false,
  agentBrowsing: false,
  downloading: false,
};

test("one hidden chat window with nothing going on lets Nyte restart, and so does no window", () => {
  expect(relaunchBlocker(CLEAR)).toBeUndefined();
  expect(relaunchBlocker({ ...CLEAR, chatWindows: 0 })).toBeUndefined();
});

test.each<[RelaunchBlocker, Partial<RelaunchProbe>]>([
  ["off", { enabled: false }],
  ["no_update", { ready: false }],
  ["app_active", { active: true }],
  ["window_visible", { visible: true }],
  ["screen_locked", { locked: true }],
  ["code_window", { codeWindow: true }],
  ["several_windows", { chatWindows: 2 }],
  ["unsaved_edits", { unsaved: true }],
  ["agent_browsing", { agentBrowsing: true }],
  ["downloading", { downloading: true }],
])("%s keeps Nyte running", (blocker, change) => {
  expect(relaunchBlocker({ ...CLEAR, ...change })).toBe(blocker);
});

function clocked() {
  const state: { at: number; blocker: RelaunchBlocker | undefined } = {
    at: 1_000_000,
    blocker: undefined,
  };
  const heard: string[] = [];
  const relaunch = autoRelaunch({
    blocker: () => state.blocker,
    relaunch: () => heard.push("relaunch"),
    waiting: (blocker) => heard.push(blocker),
    now: () => state.at,
  });

  return { state, heard, check: () => relaunch.check() };
}

test("it restarts only after a whole quiet minute, and a glance at the window starts the minute over", () => {
  const { state, heard, check } = clocked();

  check();
  state.at += SETTLE_MS - 1;
  check();
  state.blocker = "window_visible";
  check();
  check();
  state.blocker = undefined;
  check();
  state.at += SETTLE_MS - 1;
  check();
  expect(heard).toEqual(["window_visible"]);
  state.at += 1;
  check();
  expect(heard).toEqual(["window_visible", "relaunch"]);
});

test("an attempt that ends without a restart isn't repeated for an hour", () => {
  const { state, heard, check } = clocked();

  check();
  state.at += SETTLE_MS;
  check();
  for (let passed = 0; passed < RETRY_MS - SETTLE_MS; passed += SETTLE_MS) {
    state.at += SETTLE_MS;
    check();
  }
  expect(heard).toEqual(["relaunch"]);
  state.at += SETTLE_MS;
  check();
  expect(heard).toEqual(["relaunch", "relaunch"]);
});
