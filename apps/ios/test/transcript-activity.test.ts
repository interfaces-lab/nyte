import { describe, expect, it } from "vitest";
import { asId } from "@nyte-ai/schema";
import type { Message, RunEnd, ToolClass, ToolPartState } from "@nyte-ai/sdk";
import type { HeadView } from "@nyte-ai/sdk/client";
import { activityFor, transcriptRows } from "../src/chat/transcript.ts";
import { createTranscriptItems } from "../src/chat/transcript-items.ts";
import { updatesLiveText } from "../src/computers/chat-frame.ts";
import { workWords } from "../src/chat/work-words.ts";
import { EMPTY_TRANSCRIPT, unsentMessage } from "../src/store/transcripts.ts";

const turn = asId<"turn">("turn1");
const run = {
  id: asId<"run">("run1"),
  head: asId<"head">("main"),
  startedAt: 1,
  attempt: 1,
  origin: { kind: "input", message: asId<"message">("user1") },
} as const;
const prompt: Message = {
  ...unsentMessage({
    id: run.origin.message,
    content: "Check the layout",
    at: 1,
    delivery: undefined,
  }),
  turn,
  status: { kind: "landed", run: run.id, commit: asId("commit1"), replaced: null },
};
const completed: RunEnd = { kind: "completed", usage: EMPTY_TRANSCRIPT.usage };
const empty = { count: 0, paths: [] };
const context = { asking: false, frozen: false };

function chat(messages: readonly Message[], end?: RunEnd): HeadView {
  return {
    ...EMPTY_TRANSCRIPT,
    messages: [prompt, ...messages],
    execution: end
      ? { kind: "idle", lastRun: { id: run.id, end, endedAt: 20 } }
      : { kind: "live", run, phase: "executing", stopping: false },
    turns: [
      {
        id: turn,
        run: run.id,
        prompt: prompt.id,
        startedAt: 1,
        endedAt: end ? 20 : null,
        state: end ? { kind: "ended", end } : { kind: "working", activity: "Exploring" },
        steps: messages.filter((message) => message.kind === "part" && message.role === "step")
          .length,
        thinkingOnly: false,
        summary: {
          failed: 0,
          stopped: 0,
          byClass: {
            read: empty,
            edit: empty,
            list: empty,
            shell: empty,
            delegate: empty,
            custom: empty,
          },
        },
      },
    ],
  };
}

function part(at: number, partKind: string, state: unknown): Extract<Message, { kind: "part" }> {
  const key = String(at);
  return {
    id: asId(key),
    part: asId(key),
    turn,
    at,
    kind: "part",
    partKind,
    role: partKind === "text" ? "answer" : "step",
    version: 1,
    state,
    status: { kind: "settled", commit: asId(key), endedAt: at + 1 },
  };
}

function tool(at: number, action: ToolClass = { kind: "read", path: "app.ts" }): Message {
  return part(at, "tool", {
    call: asId(String(at)),
    name: action.kind,
    args: {},
    class: action,
    phase: "settled",
    outcome: { kind: "ok", content: [], output: null, parts: [] },
    changes: null,
  } satisfies ToolPartState);
}

const steps = [
  tool(2),
  part(4, "text", { markdown: "I found a gap.", signature: null }),
  part(6, "thinking", { markdown: "Check the inset", merged: 1, signature: null }),
  tool(8),
];
const answer = part(10, "text", { markdown: "Fixed the inset.", signature: null });

describe("conversation activity", () => {
  it("keeps one run key from the first status through interleaved answers and steps", () => {
    const first = chat([]);
    const live = chat(steps);
    const initial = transcriptRows(first).at(-1);
    expect(initial?.kind).toBe("work");
    if (initial?.kind !== "work") throw new Error("Expected the live status");
    expect(activityFor(first, initial.id)?.steps).toEqual([]);
    const rows = transcriptRows(live);
    expect(rows.map((row) => row.kind)).toEqual(["time", "user", "answer", "work"]);
    expect(rows.at(-1)?.id).toBe(initial.id);
    expect(activityFor(live, initial.id)?.steps.map((step) => step.id)).toEqual(["2", "6", "8"]);
  });

  it("moves activity to the last reply without losing the open sheet", () => {
    const settled = chat([...steps, answer], completed);
    const rows = transcriptRows(settled);
    expect(rows.map((row) => row.kind)).toEqual(["time", "user", "answer", "answer"]);
    expect(rows[2]).not.toHaveProperty("activity");
    const last = rows.at(-1);
    if (last?.kind !== "answer" || !last.activity) throw new Error("Missing View Activity");
    expect(last.activity).toBe(transcriptRows(chat(steps)).at(-1)?.id);
    expect(activityFor(settled, last.activity)?.steps.map((step) => step.id)).toEqual([
      "2",
      "6",
      "8",
    ]);
    expect(activityFor(settled, "run:unknown")).toBeUndefined();
    expect(transcriptRows(chat([answer], completed)).at(-1)).not.toHaveProperty("activity");
  });

  it("keeps View Activity scoped to its turn when the next run starts", () => {
    const first = chat([tool(2), answer], completed);
    const previous = first.turns[0];
    if (!previous) throw new Error("Missing turn");
    const nextTurn = asId<"turn">("turn2");
    const nextRun = {
      ...run,
      id: asId<"run">("run2"),
      startedAt: 21,
      origin: { kind: "continuation", from: "job" },
    } as const;
    const current: HeadView = {
      ...first,
      execution: { kind: "live", run: nextRun, phase: "executing", stopping: false },
      turns: [
        ...first.turns,
        {
          ...previous,
          id: nextTurn,
          run: nextRun.id,
          prompt: null,
          startedAt: 21,
          endedAt: null,
          state: { kind: "working", activity: "Reading" },
        },
      ],
      messages: [...first.messages, { ...tool(22), turn: nextTurn }],
    };
    const rows = transcriptRows(current);
    const reply = rows.at(-2);
    const latest = rows.at(-1);
    if (reply?.kind !== "answer" || !reply.activity || latest?.kind !== "work") {
      throw new Error("Expected a reply and a live activity");
    }
    expect(activityFor(current, reply.activity)?.steps.map((step) => step.id)).toEqual(["2"]);
    expect(activityFor(current, latest.id)?.steps.map((step) => step.id)).toEqual(["22"]);
    expect(workWords(latest, context).lead).toBe("Reading");
  });

  it("retains failures and stops after partial replies", () => {
    const failed: RunEnd = {
      kind: "failed",
      failure: { class: "network", message: "Disconnected" },
    };
    const stopped: RunEnd = { kind: "stopped" };
    for (const end of [failed, stopped]) {
      const rows = transcriptRows(chat(steps, end));
      expect(rows.at(-2)?.kind).toBe("answer");
      const row = rows.at(-1);
      if (row?.kind !== "work") throw new Error("Missing outcome");
      expect(workWords(row, context).tone).toBe(end.kind);
      expect(row.steps).toHaveLength(3);
    }
  });

  it("leaves a visible outcome when no answer arrives", () => {
    for (const messages of [[], [tool(2)]]) {
      const row = transcriptRows(chat(messages, completed)).at(-1);
      if (row?.kind !== "work") throw new Error("Missing outcome");
      expect(workWords(row, context).lead).toBe("Finished without a reply");
    }
  });

  it("preserves child links and queued prompts ahead of the live line", () => {
    const child = asId<"session">("child");
    const task = tool(2, { kind: "delegate", role: "task", child, title: "Check spacing" });
    const queued = unsentMessage({
      id: "later",
      content: "Also check light mode",
      at: 15,
      delivery: "queue",
    });
    const rows = transcriptRows({ ...chat([task, answer]), queue: [queued] });
    expect(rows.map((row) => row.kind)).toEqual([
      "time",
      "user",
      "agents",
      "answer",
      "user",
      "work",
    ]);
    expect(rows[2]).toMatchObject({ agents: [{ child }] });
    expect(rows.at(-2)?.id).toBe("submission:later");
  });

  it("shows approval, question and stale states without waiting for a label change", () => {
    const waiting: HeadView = {
      ...chat([tool(2)]),
      execution: { kind: "waiting", run, on: { kind: "part", part: asId("2") } },
    };
    const row = transcriptRows(waiting).at(-1);
    if (row?.kind !== "work") throw new Error("Missing decision");
    expect(workWords(row, context).lead).toBe("Needs approval");
    expect(workWords(row, { ...context, asking: true }).lead).toBe("Waiting for your answer");
    expect(workWords(row, { ...context, frozen: true }).tone).toBe("stale");
  });
});

describe("transcript item identity", () => {
  const liveAnswer = (markdown: string): Message => ({
    ...part(10, "text", { markdown, signature: null }),
    version: markdown.length,
    status: { kind: "live", run: run.id },
  });
  const initial = chat([...steps, liveAnswer("Hello")]);
  const update = {
    ...initial,
    messages: [...initial.messages.slice(0, -1), liveAnswer("Hello world")],
  };

  it("reuses every item except the changed answer, including the live activity", () => {
    const select = createTranscriptItems();
    const first = select(initial, false);
    const next = select(update, false);
    expect(updatesLiveText(initial, update)).toBe(true);
    expect(next.map((item) => item.row)).toEqual(transcriptRows(update));
    expect(next.filter((item, i) => item !== first[i]).map((item) => item.messageId)).toEqual([
      "10",
    ]);
    expect(select(update, false)).toBe(next);
    expect(select(update, true)[1]?.row.kind).toBe("parent");
  });

  it("never defers history changes, queued sends, stops, approvals or settled replies", () => {
    const select = createTranscriptItems();
    const cases: HeadView[] = [
      {
        ...update,
        messages: [{ ...prompt, content: "Replacement prompt" }, ...update.messages.slice(1)],
      },
      {
        ...update,
        queue: [unsentMessage({ id: "next", content: "Next", at: 10, delivery: "queue" })],
      },
      { ...update, execution: { kind: "live", run, phase: "responding", stopping: true } },
      { ...update, execution: { kind: "waiting", run, on: { kind: "part", part: asId("2") } } },
      chat([...steps, answer], completed),
    ];
    for (const next of cases) {
      select(initial, false);
      expect(updatesLiveText(initial, next)).toBe(false);
      expect(select(next, false).map((item) => item.row)).toEqual(transcriptRows(next));
    }
  });
});
