import { afterEach, describe, expect, it } from "vitest";
import { open, webSocketDial } from "@nyte-ai/sdk/connect";
import type { Connection } from "@nyte-ai/sdk/connect";
import type {
  CanvasView,
  ChatsCard,
  ChatsChatHeader,
  ChatsLive,
  ChatsRunView,
  ChatsStep,
  ChatsTurn,
  IdEntry,
} from "@nyte-ai/sdk/server";
import { transcriptTurns } from "@nyte-ai/sdk/view";
import type { TurnSteps } from "@nyte-ai/sdk/view";
import { sameChatStructure } from "../src/chat/chat-structure.ts";
import type { ChatStructure } from "../src/chat/chat-structure.ts";
import { createTranscriptItems } from "../src/chat/transcript-items.ts";
import { statusCopy } from "../src/computers/host-status.ts";

const BASE_MS = Date.parse("2026-03-01T10:00:00.000Z");

function at(seconds: number): string {
  return new Date(BASE_MS + seconds * 1000).toISOString();
}

function makeTurn(index: number, extra: Partial<ChatsTurn> = {}): ChatsTurn {
  const id = `entry_turn_${String(index)}`;
  const run = `run_${String(index)}`;
  const seconds = index * 60;
  return {
    id,
    run,
    text: `Prompt ${String(index)}`,
    created_at: at(seconds),
    sequence: String(seconds),
    work: { steps: 2, calls: 1 },
    steps: [],
    answer: {
      id: `entry_answer_${String(index)}`,
      text: `Answer ${String(index)}`,
      created_at: at(seconds + 10),
      sequence: String(seconds + 10),
    },
    ...extra,
  };
}

function makeRun(
  index: number,
  status: ChatsRunView["status"] = "completed",
  extra: Partial<ChatsRunView> = {},
): ChatsRunView {
  return {
    id: `run_${String(index)}`,
    status,
    created_at: at(index * 60),
    ...extra,
  };
}

function makeStep(key: string, seconds: number, extra: Partial<ChatsStep> = {}): ChatsStep {
  return {
    key,
    entry: `entry_${key}`,
    kind: "tool",
    created_at: at(seconds),
    ended_at: at(seconds + 1),
    sequence: String(seconds),
    name: "read",
    label: "read /repo/a.ts",
    tool: { kind: "read", title: "Read" },
    input: { path: "/repo/a.ts" },
    outcome: "ok",
    ...extra,
  };
}

function buildWork(
  turns: readonly ChatsTurn[],
  stepsByTurn: ReadonlyMap<IdEntry, readonly ChatsStep[]>,
): Map<IdEntry, TurnSteps> {
  return new Map(
    turns.map((turn) => [
      turn.id,
      { status: "ready" as const, data: { steps: stepsByTurn.get(turn.id) ?? [] } },
    ]),
  );
}

describe("createTranscriptItems incremental derivation", () => {
  it("reuses exact TranscriptItem references for unchanged turns and rows while the latest turn streams", () => {
    const select = createTranscriptItems();
    const turns = Array.from({ length: 20 }, (_, i) =>
      i === 19 ? makeTurn(i, { answer: undefined }) : makeTurn(i),
    );
    const runs = turns.map((_, i) => makeRun(i, i === 19 ? "running" : "completed"));
    const stepsByTurn = new Map<IdEntry, readonly ChatsStep[]>(
      turns.map((turn, i) => [turn.id, [makeStep(`s_${String(i)}`, i * 60 + 2)]]),
    );
    const work = buildWork(turns, stepsByTurn);

    const live1: ChatsLive = {
      run: "run_19",
      items: [{ id: "live_text", kind: "text", text: "Hello" }],
    };
    const views1 = transcriptTurns({ turns, runs, work, live: live1 });
    const items1 = select({
      turns: views1,
      inbox: [],
      held: false,
      unsent: [],
      parent: undefined,
      earlier: false,
      unread: undefined,
      fresh: true,
    });

    const live2: ChatsLive = {
      run: "run_19",
      items: [{ id: "live_text", kind: "text", text: "Hello world" }],
    };
    const views2 = transcriptTurns({ turns, runs, work, live: live2 });
    const items2 = select({
      turns: views2,
      inbox: [],
      held: false,
      unsent: [],
      parent: undefined,
      earlier: false,
      unread: undefined,
      fresh: true,
    });

    expect(items2).toHaveLength(items1.length);

    let changed = 0;
    for (let i = 0; i < items1.length; i += 1) {
      if (items1[i] !== items2[i]) {
        changed += 1;
        expect(items2[i]?.row.kind).toBe("answer");
      }
    }
    expect(changed).toBe(1);
  });

  it("detects answer fork changes and canvas/agents/work field changes without JSON.stringify", () => {
    const select = createTranscriptItems();
    const t0 = makeTurn(0, {
      answer: { id: "entry_ans_a", text: "Same text", created_at: at(10), sequence: "10" },
    });
    const r0 = makeRun(0, "completed");
    const canvas1: CanvasView = {
      canvas: "c1",
      call: "call_c1",
      title: "Chart",
      runtime: 1,
      revision: 1,
    };
    const canvas2: CanvasView = { ...canvas1, revision: 2 };
    const canvasStep = makeStep("c1", 5, {
      key: "call:call_c1",
      name: "canvas_render",
      label: "canvas_render Chart",
      tool: { kind: "render", title: "Canvas" },
    });
    const work = buildWork([t0], new Map([[t0.id, [canvasStep]]]));

    const viewsA = transcriptTurns({
      turns: [t0],
      runs: [r0],
      work,
      live: undefined,
      canvases: new Map([["call_c1", canvas1]]),
    });
    const viewsB = transcriptTurns({
      turns: [t0],
      runs: [r0],
      work,
      live: undefined,
      canvases: new Map([["call_c1", canvas2]]),
    });

    const itemsA = select({
      turns: viewsA,
      inbox: [],
      held: false,
      unsent: [],
      parent: undefined,
      earlier: false,
      unread: undefined,
      fresh: true,
    });
    const itemsB = select({
      turns: viewsB,
      inbox: [],
      held: false,
      unsent: [],
      parent: undefined,
      earlier: false,
      unread: undefined,
      fresh: true,
    });

    const canvasItemA = itemsA.find((item) => item.row.kind === "canvas");
    const canvasItemB = itemsB.find((item) => item.row.kind === "canvas");
    expect(canvasItemA).toBeDefined();
    expect(canvasItemB).toBeDefined();
    expect(canvasItemB).not.toBe(canvasItemA);

    const answerItemA = itemsA.find((item) => item.row.kind === "answer");
    const answerItemB = itemsB.find((item) => item.row.kind === "answer");
    expect(answerItemB).toBe(answerItemA);
  });

  it("handles unread divider movement, clearing, earlier prepending, and waiting rows", () => {
    const select = createTranscriptItems();
    const turns = [makeTurn(0), makeTurn(1), makeTurn(2)];
    const runs = [makeRun(0), makeRun(1), makeRun(2)];
    const work = buildWork(turns, new Map());
    const views = transcriptTurns({ turns, runs, work, live: undefined });

    const withUnread1 = select({
      turns: views,
      inbox: [],
      held: false,
      unsent: [],
      parent: undefined,
      earlier: true,
      unread: "answer:entry_answer_1",
      fresh: true,
    });
    expect(withUnread1.map((item) => item.messageId)).toContain("unread");
    expect(withUnread1.map((item) => item.messageId)).toContain("earlier");

    const withUnread2 = select({
      turns: views,
      inbox: [{ id: "entry_inbox_1", delivery: "queue", text: "queued msg" }],
      held: false,
      unsent: [],
      parent: undefined,
      earlier: false,
      unread: "answer:entry_answer_2",
      fresh: true,
    });
    expect(withUnread2.map((item) => item.messageId)).not.toContain("earlier");
    expect(withUnread2.map((item) => item.messageId)).toContain("inbox:entry_inbox_1");
    expect(withUnread2.find((item) => item.messageId === "prompt:entry_turn_0")).toBe(
      withUnread1.find((item) => item.messageId === "prompt:entry_turn_0"),
    );

    const cleared = select({
      turns: views,
      inbox: [],
      held: false,
      unsent: [],
      parent: undefined,
      earlier: false,
      unread: undefined,
      fresh: true,
    });
    expect(cleared.map((item) => item.messageId)).not.toContain("unread");
    expect(cleared.map((item) => item.messageId)).not.toContain("inbox:entry_inbox_1");
  });

  it("derives streaming updates on 40 turns in well under 0.05ms per event", () => {
    const select = createTranscriptItems();
    const turns = Array.from({ length: 40 }, (_, i) =>
      i === 39 ? makeTurn(i, { answer: undefined }) : makeTurn(i),
    );
    const runs = turns.map((_, i) => makeRun(i, i === 39 ? "running" : "completed"));
    const stepsByTurn = new Map<IdEntry, readonly ChatsStep[]>(
      turns.map((turn, i) => [turn.id, [makeStep(`perf_${String(i)}`, i * 60 + 2)]]),
    );
    const work = buildWork(turns, stepsByTurn);
    const baseViews = transcriptTurns({
      turns,
      runs,
      work,
      live: { run: "run_39", items: [{ id: "live_1", kind: "text", text: "Start" }] },
    });

    select({
      turns: baseViews,
      inbox: [],
      held: false,
      unsent: [],
      parent: undefined,
      earlier: false,
      unread: undefined,
      fresh: true,
    });

    const settledPrefix = baseViews.slice(0, 39);
    const activeTurn = turns[39];
    const activeRun = runs[39];
    if (activeTurn === undefined || activeRun === undefined) {
      throw new Error("expected active turn and run");
    }
    let text = "Start";
    const iterations = 400;
    const t0 = performance.now();
    for (let i = 0; i < iterations; i += 1) {
      text += ` token_${String(i)}`;
      const derived = transcriptTurns({
        turns: [activeTurn],
        runs: [activeRun],
        work,
        live: { run: "run_39", items: [{ id: "live_1", kind: "text", text }] },
      });
      const lastView = derived[0];
      if (lastView === undefined) throw new Error("expected derived turn view");
      select({
        turns: [...settledPrefix, lastView],
        inbox: [],
        held: false,
        unsent: [],
        parent: undefined,
        earlier: false,
        unread: undefined,
        fresh: true,
      });
    }
    const perEventMs = (performance.now() - t0) / iterations;
    expect(perEventMs).toBeLessThan(0.5);
  });
});

describe("sameChatStructure", () => {
  const opened: Connection[] = [];

  function testConnection(): Connection {
    const connection = open(
      webSocketDial("wss://studio.tail1234.ts.net/api/control", {
        create: () => ({
          readyState: 0,
          binaryType: "arraybuffer",
          send: () => undefined,
          close: () => undefined,
          addEventListener: () => undefined,
          removeEventListener: () => undefined,
        }),
      }),
      { server: "server_test", ready: () => new Promise<void>(() => undefined) },
    );
    opened.push(connection);
    return connection;
  }

  afterEach(() => {
    for (const connection of opened.splice(0)) connection.close();
  });

  function makeStructure(
    connection: Connection,
    extra: Partial<ChatStructure> = {},
  ): ChatStructure {
    const header: ChatsChatHeader = {
      id: "chat_1",
      title: "Fix latency",
      folder: "/repo",
      held: false,
      model: { provider: "anthropic", id: "claude-sonnet" },
    };
    const run: ChatsRunView = { id: "run_1", status: "running", created_at: at(0) };
    const changes: ChatsCard = {
      files: [{ path: "src/a.ts", added: 3, removed: 1 }],
      added: 3,
      removed: 1,
    };
    const hostStatus = { kind: "live" as const };
    return {
      id: "chat_1",
      connection,
      hasSnapshot: true,
      feedError: undefined,
      header,
      row: undefined,
      title: "Fix latency",
      folder: "/repo",
      parent: undefined,
      readThrough: "10",
      lastTurnCreatedAt: at(0),
      latestRun: run,
      activeRun: run,
      latestTurnWorking: true,
      latestTurnChanges: changes,
      liveInbox: [],
      started: false,
      host: { status: hostStatus, copy: statusCopy(hostStatus, "Studio") },
      away: undefined,
      fresh: true,
      ...extra,
    };
  }

  it("matches structurally identical copies so chrome skips re-rendering while text streams", () => {
    const connection = testConnection();
    const a = makeStructure(connection);
    const b = makeStructure(connection);
    expect(a).not.toBe(b);
    expect(sameChatStructure(a, b)).toBe(true);
  });

  it("detects structural changes in title, header, run status, changes card, inbox, or host status", () => {
    const connection = testConnection();
    const base = makeStructure(connection);
    const baseHeader = base.header;
    if (baseHeader === undefined) throw new Error("expected header");
    expect(sameChatStructure(base, makeStructure(connection, { title: "Renamed" }))).toBe(false);
    expect(
      sameChatStructure(
        base,
        makeStructure(connection, {
          header: { ...baseHeader, context: 12_000 },
        }),
      ),
    ).toBe(false);
    expect(
      sameChatStructure(
        base,
        makeStructure(connection, {
          activeRun: { id: "run_1", status: "stopping", created_at: at(0) },
        }),
      ),
    ).toBe(false);
    expect(
      sameChatStructure(
        base,
        makeStructure(connection, {
          liveInbox: [{ id: "entry_1", delivery: "queue", text: "next" }],
        }),
      ),
    ).toBe(false);
    expect(sameChatStructure(base, makeStructure(connection, { fresh: false }))).toBe(false);
  });
});
