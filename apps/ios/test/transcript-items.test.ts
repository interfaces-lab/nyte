import { describe, expect, it } from "vitest";
import type { Unsent } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";
import type { ChatsLive, ChatsRunView, ChatsStep, ChatsTurn, StoreItem } from "@nyte-ai/sdk/server";
import { transcriptTurns } from "@nyte-ai/sdk/view";
import type { TurnSteps } from "@nyte-ai/sdk/view";
import { createTranscriptItems, transcriptRows } from "../src/chat/transcript-items.ts";
import type { TranscriptRow, TranscriptSource } from "../src/chat/transcript-items.ts";

const AT = "2026-12-11T16:58:01.000Z";

function turn(id: string, run: string, extra: Partial<ChatsTurn> = {}): ChatsTurn {
  return { id, run, created_at: AT, sequence: "1", text: `Ask ${id}`, work: {}, ...extra };
}

function run(id: string, status: ChatsRunView["status"], extra: Partial<ChatsRunView> = {}) {
  return { id, status, created_at: AT, ...extra } satisfies ChatsRunView;
}

function read(path: string): ChatsStep {
  return {
    key: `call:${path}`,
    entry: `entry_${path}`,
    created_at: AT,
    kind: "tool",
    name: "read",
    tool: { kind: "read" },
    input: { path },
    outcome: "ok",
    result: `entry_result_${path}`,
  };
}

function reading(path: string): ChatsStep {
  return { ...read(path), outcome: undefined, result: undefined };
}

interface Chat {
  readonly turns: readonly ChatsTurn[];
  readonly runs: readonly ChatsRunView[];
  readonly steps?: Readonly<Record<string, readonly ChatsStep[]>>;
  readonly live?: ChatsLive;
}

function source(chat: Chat, extra: Partial<TranscriptSource> = {}): TranscriptSource {
  const work = new Map<string, TurnSteps>(
    chat.turns.map((t) => [t.id, { status: "ready", data: { steps: chat.steps?.[t.id] ?? [] } }]),
  );
  return {
    turns: transcriptTurns({ turns: chat.turns, runs: chat.runs, work, live: chat.live }),
    inbox: [],
    unsent: [],
    parent: undefined,
    earlier: false,
    unread: undefined,
    fresh: true,
    ...extra,
  };
}

function kinds(rows: readonly TranscriptRow[]): string[] {
  return rows.map((row) => (row.kind === "work" ? `work:${row.words.lead}` : row.kind));
}

const answered = turn("entry_1", "run_1", {
  answer: { id: "entry_a", created_at: AT, sequence: "4", text: "All done." },
});

describe("transcript rows", () => {
  it("keeps step groups off the transcript and links the answer to them", () => {
    const rows = transcriptRows(
      source({
        turns: [answered],
        runs: [run("run_1", "completed")],
        steps: { entry_1: [read("a.ts")] },
      }),
    );

    expect(kinds(rows)).toEqual(["time", "user", "answer"]);
    expect(rows.at(-1)).toMatchObject({ text: "All done.", activity: "entry_1" });
  });

  it("puts the working turn's line last, after the messages waiting for it", () => {
    const inbox: StoreItem[] = [
      { id: "entry_s", delivery: "steer", text: "Also check b" },
      { id: "entry_q", delivery: "queue", text: "Then deploy" },
    ];
    const rows = transcriptRows(
      source(
        {
          turns: [turn("entry_1", "run_1")],
          runs: [run("run_1", "running")],
          steps: { entry_1: [reading("src/a.ts")] },
        },
        { inbox },
      ),
    );

    expect(kinds(rows)).toEqual(["time", "user", "user", "user", "work:Exploring a.ts"]);
    expect(rows.slice(2).map((row) => (row.kind === "user" ? row.delivery.kind : ""))).toEqual([
      "joining",
      "queued",
      "",
    ]);
    expect(rows.at(-1)).toMatchObject({ kind: "work", turn: "entry_1", startedAt: Date.parse(AT) });
  });

  it("says a working turn was last seen working while the server is out of reach", () => {
    const rows = transcriptRows(
      source(
        { turns: [turn("entry_1", "run_1")], runs: [run("run_1", "running")] },
        { fresh: false },
      ),
    );

    expect(rows.at(-1)).toMatchObject({
      words: { tone: "stale", lead: "Last seen working" },
      startedAt: undefined,
    });
  });

  it("names what the run waits on and the reply it is writing", () => {
    const waiting = transcriptRows(
      source({
        turns: [turn("entry_1", "run_1")],
        runs: [run("run_1", "running", { waiting: { on: "owner" } })],
      }),
    );
    const writing = transcriptRows(
      source({
        turns: [turn("entry_1", "run_1")],
        runs: [run("run_1", "running")],
        live: { run: "run_1", items: [{ id: "reply", kind: "text", text: "Here" }] },
      }),
    );

    expect(waiting.at(-1)).toMatchObject({ words: { tone: "needsYou" } });
    expect(kinds(writing)).toEqual(["time", "user", "answer", "work:Writing"]);
    expect(writing[2]).toMatchObject({ text: "Here", streaming: true });
  });

  it("ends a failed or stopped run's last turn with a line that says so", () => {
    const failed = transcriptRows(
      source({
        turns: [turn("entry_1", "run_1")],
        runs: [run("run_1", "failed", { failure: "rate_limit", error: "429" })],
      }),
    );
    const stopped = transcriptRows(
      source({
        turns: [turn("entry_1", "run_1")],
        runs: [run("run_1", "stopped")],
        steps: { entry_1: [reading("a.ts")] },
      }),
    );

    expect(failed.at(-1)).toMatchObject({
      kind: "work",
      words: { tone: "failed", lead: "Failed" },
    });
    expect(stopped.at(-1)).toMatchObject({
      words: { tone: "stopped", lead: "Stopped", detail: "· 1 tool didn't finish" },
    });
  });

  it("says a run that didn't answer Stop isn't responding, and why a forced one stopped", () => {
    const unresponsive = transcriptRows(
      source({ turns: [turn("entry_1", "run_1")], runs: [run("run_1", "unresponsive")] }),
    );
    const forced = transcriptRows(
      source({
        turns: [turn("entry_1", "run_1")],
        runs: [run("run_1", "stopped", { error: "Force stopped" })],
      }),
    );

    expect(unresponsive.at(-1)).toMatchObject({
      words: { tone: "failed", lead: "Not responding", note: "Stop again to force it" },
      startedAt: undefined,
    });
    expect(forced.at(-1)).toMatchObject({
      words: { tone: "stopped", lead: "Stopped", note: "Force stopped" },
    });
  });

  it("counts down a provider retry, and offers what gets a failed run going again", () => {
    const retry = { attempt: 2, until: "2026-01-01T00:00:10Z", reason: "Overloaded" };
    const retrying = transcriptRows(
      source({ turns: [turn("entry_1", "run_1")], runs: [run("run_1", "running", { retry })] }),
    );
    const full = transcriptRows(
      source({
        turns: [turn("entry_1", "run_1")],
        runs: [run("run_1", "failed", { failure: "context_window", error: "too long" })],
      }),
    );

    expect(retrying.at(-1)).toMatchObject({ words: { tone: "retrying", retry } });
    expect(full.at(-1)).toMatchObject({
      words: { tone: "failed", recovery: "compact", note: undefined },
    });
  });

  it("shows a subagent's messages as its parent's, and a report as its sender's", () => {
    const child = transcriptRows(
      source(
        { turns: [turn("entry_1", "run_1")], runs: [run("run_1", "completed")] },
        { parent: "chat_parent" },
      ),
    );
    const report = transcriptRows(
      source({
        turns: [turn("entry_1", "run_1", { from: "chat_child" })],
        runs: [run("run_1", "completed")],
      }),
    );

    expect(child[1]).toMatchObject({ kind: "parent", parent: "chat_parent" });
    expect(report[1]).toMatchObject({ kind: "relayed", from: "chat_child" });
  });

  it("marks older turns to read and the first unread reply", () => {
    const rows = transcriptRows(
      source(
        { turns: [answered], runs: [run("run_1", "completed")] },
        { earlier: true, unread: "answer:entry_a" },
      ),
    );

    expect(kinds(rows)).toEqual(["earlier", "time", "user", "unread", "answer"]);
  });

  it("shows an outbox message until it lands, and why the server refused one", () => {
    const sending: Unsent = { id: "entry_1", chat: "chat_a", text: "Hi", state: "sending" };
    const refused: Unsent = {
      id: "entry_2",
      chat: "chat_a",
      text: "Again",
      state: "refused",
      error: new ServerError("bad_request", "Too long"),
    };
    const rows = transcriptRows(
      source(
        { turns: [answered], runs: [run("run_1", "completed")] },
        { unsent: [sending, refused] },
      ),
    );

    expect(rows.filter((row) => row.id.startsWith("outbox:"))).toEqual([
      expect.objectContaining({
        entry: "entry_2",
        delivery: { kind: "refused", reason: "Too long" },
      }),
    ]);
  });

  it("lets a queued message move ahead of the queued one before it", () => {
    const inbox: StoreItem[] = [
      { id: "entry_q1", delivery: "queue", text: "First" },
      { id: "entry_s1", delivery: "steer", text: "Now" },
      { id: "entry_q2", delivery: "queue", text: "Second" },
    ];
    const rows = transcriptRows(
      source({ turns: [answered], runs: [run("run_1", "completed")] }, { inbox }),
    ).filter((row) => row.kind === "user" && row.waiting === "inbox");

    expect(rows.map((row) => (row.kind === "user" ? row.queuedBefore : null))).toEqual([
      undefined,
      undefined,
      "entry_q1",
    ]);
  });

  it("forks from a turn's answer and reports a run's ended jobs after its turn", () => {
    const rows = transcriptRows(
      source(
        { turns: [answered], runs: [run("run_1", "completed")] },
        { reports: new Set(["run_1"]) },
      ),
    );

    expect(kinds(rows)).toEqual(["time", "user", "answer", "jobs"]);
    expect(rows[2]).toMatchObject({ kind: "answer", fork: "entry_a" });
    expect(rows[3]).toEqual({ kind: "jobs", id: "jobs:run_1", run: "run_1" });
  });
});

describe("transcript items", () => {
  it("keeps a row's item while it draws the same, so streaming redraws only the reply", () => {
    const select = createTranscriptItems();
    const chat = (text: string): Chat => ({
      turns: [answered, turn("entry_2", "run_2")],
      runs: [run("run_1", "completed"), run("run_2", "running")],
      live: { run: "run_2", items: [{ id: "reply", kind: "text", text }] },
    });
    const before = select(source(chat("Hel")));
    const after = select(source(chat("Hello")));
    const changed = after.filter((item, index) => item !== before[index]);

    expect(after).toHaveLength(before.length);
    expect(changed.map((item) => item.messageId)).toEqual(["response:reply"]);
  });
});
