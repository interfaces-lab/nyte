import { describe, expect, it } from "vitest";
import type { ChildTask, ToolMessage } from "@nyte-ai/sdk/view";
import {
  agentStatus,
  callAgent,
  countWords,
  finishedWords,
  runAgentState,
  shownState,
  spelledStatus,
  spokenStatus,
} from "../src/chat/agent-status.ts";

const MINUTE = 60_000;

const task = (extra: Partial<ChildTask> = {}): ChildTask => ({
  kind: "child",
  id: "chat_b",
  title: "Fix the tests",
  state: "working",
  live: true,
  stopped: false,
  startedAt: 1000,
  endedAt: undefined,
  ...extra,
});

const call = (outcome: "running" | "ok" | "stopped", child: string | null = "chat_b") =>
  ({
    kind: "part",
    id: "call:a",
    at: 0,
    partKind: "tool",
    status: outcome === "running" ? { kind: "live" } : { kind: "settled", endedAt: undefined },
    state:
      outcome === "running"
        ? {
            call: "call:a",
            name: "task",
            args: null,
            class: { kind: "delegate", role: "task", title: "Review the diff", child },
            phase: "running",
            progress: null,
          }
        : {
            call: "call:a",
            name: "task",
            args: null,
            class: { kind: "delegate", role: "task", title: "Review the diff", child },
            phase: "settled",
            outcome: outcome === "ok" ? { kind: "ok", content: [] } : { kind: "stopped" },
            changes: null,
            edits: [],
          },
  }) satisfies ToolMessage;

describe("subagent state", () => {
  it("reads a stop as stopped and work on a server that isn't live as stale", () => {
    expect(shownState({ state: "done", stopped: true }, false)).toBe("neutral");
    expect(shownState({ state: "working" }, true)).toBe("stale");
    expect(shownState({ state: "waiting" }, true)).toBe("needsYou");
  });

  it("takes the child's own row over the call that started it", () => {
    expect(callAgent(call("running"), [task({ state: "waiting" })], false)).toMatchObject({
      id: "call:a",
      child: "chat_b",
      title: "Fix the tests",
      state: "needsYou",
    });
  });

  it("stands on the call alone until the child's row is read", () => {
    expect(callAgent(call("running", null), [], false)).toMatchObject({
      child: undefined,
      title: "Review the diff",
      state: "working",
      startedAt: undefined,
    });
    expect(callAgent(call("stopped"), [], false).state).toBe("neutral");
    expect(callAgent(call("ok"), [], false).state).toBe("finished");
  });

  it("reads a run waiting on the owner as needing the person", () => {
    const run = { id: "run_a", created_at: "2026-12-11T16:58:00.000Z" };

    expect(runAgentState({ ...run, status: "running", waiting: { on: "owner" } }, false)).toBe(
      "needsYou",
    );
    expect(runAgentState({ ...run, status: "stopped" }, false)).toBe("neutral");
    expect(runAgentState(undefined, false)).toBe("finished");
  });
});

describe("status words", () => {
  it("counts the clock in whole minutes and leaves out the first", () => {
    const going = { state: "working", startedAt: 0, endedAt: undefined } as const;

    expect(agentStatus({ ...going, now: 30_000, minutes: true })).toEqual({
      word: "Working",
      rest: "",
    });
    expect(agentStatus({ ...going, now: 4 * MINUTE + 12_000, minutes: true }).rest).toBe(" · 4m");
    expect(agentStatus({ ...going, now: 4 * MINUTE + 12_000 }).rest).toBe(" · 4m 12s");
  });

  it("gives a settled run its final duration", () => {
    expect(agentStatus({ state: "finished", startedAt: 0, endedAt: 12 * MINUTE, now: 0 })).toEqual({
      word: "Finished",
      rest: " in 12m",
    });
  });

  it("speaks durations as words", () => {
    const status = { word: "Working", rest: " · 4m 12s" };

    expect(spokenStatus(status)).toBe("Working, 4 minutes 12 seconds");
    expect(spelledStatus({ word: "Running", rest: " · 1m" })).toBe("Running · 1 minute");
  });

  it("names those that need the person first", () => {
    expect(countWords({ waiting: 1, working: 2, retrying: 0 })).toEqual([
      "1 needs you",
      "2 working",
    ]);
    expect(countWords({ waiting: 2, working: 0, retrying: 1 })).toEqual([
      "2 need you",
      "1 retrying",
    ]);
    expect(finishedWords(3, true)).toBe("3 agents finished");
    expect(finishedWords(2, false)).toBe("2 more finished");
  });
});
