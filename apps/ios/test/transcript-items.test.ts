import { afterEach, describe, expect, it } from "vitest";
import { open, webSocketDial } from "@nyte-ai/sdk/connect";
import type { Connection } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";
import type {
  CanvasView,
  ChatsCard,
  ChatsChatHeader,
  ChatsLive,
  ChatsRunView,
  ChatsStep,
  ChatsTurn,
  IdEntry,
  StoreItem,
} from "@nyte-ai/sdk/server";
import { transcriptTurns } from "@nyte-ai/sdk/view";
import type { TurnSteps } from "@nyte-ai/sdk/view";
import { sameChatStructure } from "../src/chat/chat-structure.ts";
import type { ChatStructure } from "../src/chat/chat-structure.ts";
import { createTranscriptItems } from "../src/chat/transcript-items.ts";
import type { TranscriptSource } from "../src/chat/transcript-items.ts";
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
  it("keeps attachments in place through upload, refusal, retry, queueing and delivery", () => {
    const select = createTranscriptItems();
    const base: TranscriptSource = {
      held: false,
      unsent: [],
      inbox: [],
      turns: [],
      runs: [],
      parent: undefined,
      earlier: false,
      unread: undefined,
      compacting: false,
      fresh: true,
    };
    const id = "entry_photos";
    const a = { kind: "local", id: "a", name: "a.jpg", uri: "file:///a.jpg" } as const;
    const b = { kind: "local", id: "b", name: "b.jpg", uri: "file:///b.jpg" } as const;
    const uploaded = {
      kind: "uploaded",
      file: { name: "a.jpg", path: "/chat/a.jpg", mime: "image/jpeg", size: 20 },
    } as const;
    const sending = { id, chat: "chat_1", text: "", state: "sending", files: [a, b] } as const;
    select(base);
    const first = select({ ...base, unsent: [sending] })[0];
    expect(first?.row).toMatchObject({ waiting: "outbox", outboxFiles: [a, b], arriving: true });
    const partial = { ...sending, files: [uploaded, b] };
    const second = select({ ...base, unsent: [partial] })[0];
    expect(second?.row).toMatchObject({ outboxFiles: [uploaded, b] });
    expect(second?.messageId).toBe(first?.messageId);
    expect(select({ ...base, unsent: [partial] })[0]).toBe(second);
    const refused = {
      ...partial,
      state: "refused",
      error: new ServerError("bad_request", "Too large"),
    } as const;
    expect(select({ ...base, unsent: [refused] })[0]?.row).toMatchObject({
      delivery: { kind: "refused", reason: "Too large" },
      outboxFiles: [uploaded, b],
    });
    expect(select({ ...base, unsent: [partial] })[0]?.messageId).toBe(first?.messageId);
    const files = [uploaded.file, { ...uploaded.file, name: "b.jpg", path: "/chat/b.jpg" }];
    const sent = {
      ...sending,
      state: "sent",
      files: files.map((file) => ({ kind: "uploaded" as const, file })),
    } as const;
    expect(select({ ...base, unsent: [sent] })[0]?.row).toMatchObject({ outboxFiles: sent.files });
    const inbox: StoreItem[] = [{ id, delivery: "queue", text: "", files }];
    expect(select({ ...base, unsent: [sent], inbox })).toMatchObject([
      { messageId: first?.messageId, row: { waiting: "inbox", files } },
    ]);
    const turns = [makeTurn(0, { id, text: "", files })];
    const runs = [makeRun(0)];
    const landed = select({
      ...base,
      unsent: [sent],
      runs,
      turns: transcriptTurns({ turns, runs, work: buildWork(turns, new Map()), live: undefined }),
    });
    expect(landed.filter((item) => item.row.kind === "user")).toMatchObject([
      { messageId: first?.messageId, row: { files, delivery: { kind: "sent" } } },
    ]);
    const restored = createTranscriptItems()({ ...base, unsent: [sending] })[0]?.row;
    expect(restored?.kind === "user" && restored.arriving).toBeFalsy();
  });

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
      runs,
      inbox: [],
      held: false,
      unsent: [],
      parent: undefined,
      earlier: false,
      unread: undefined,
      compacting: false,
      fresh: true,
    });

    const live2: ChatsLive = {
      run: "run_19",
      items: [{ id: "live_text", kind: "text", text: "Hello world" }],
    };
    const views2 = transcriptTurns({ turns, runs, work, live: live2 });
    const items2 = select({
      turns: views2,
      runs,
      inbox: [],
      held: false,
      unsent: [],
      parent: undefined,
      earlier: false,
      unread: undefined,
      compacting: false,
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

  it("keeps running work above a message sent after it started, and says what it did once that message lands", () => {
    const select = createTranscriptItems();
    const shared = {
      held: false,
      unsent: [],
      parent: undefined,
      earlier: false,
      unread: undefined,
      compacting: false,
    };
    const first = makeTurn(0, { answer: undefined });
    const running = makeStep("call_1", 2, { ended_at: undefined, outcome: undefined });
    const run = makeRun(0, "running");
    const steer: StoreItem = {
      id: "entry_steer",
      delivery: "steer",
      text: "O2 first",
    };

    const sent = select({
      ...shared,
      turns: transcriptTurns({
        turns: [first],
        runs: [run],
        work: buildWork([first], new Map([[first.id, [running]]])),
        live: { run: run.id, items: [] },
      }),
      runs: [run],
      inbox: [steer],
      fresh: true,
    });

    expect(sent.map((item) => item.messageId)).toEqual([
      `time:${first.id}`,
      `prompt:${first.id}`,
      `work:${first.id}`,
      "inbox:entry_steer",
    ]);

    const second = makeTurn(1, { id: steer.id, run: run.id, answer: undefined });
    const landed = select({
      ...shared,
      turns: transcriptTurns({
        turns: [first, second],
        runs: [run],
        work: buildWork([first, second], new Map([[first.id, [makeStep("call_1", 2)]]])),
        live: { run: run.id, items: [] },
      }),
      runs: [run],
      inbox: [],
      fresh: true,
    });

    expect(landed.map((item) => item.messageId)).toEqual([
      `time:${first.id}`,
      `prompt:${first.id}`,
      `work:${first.id}`,
      `prompt:${second.id}`,
      `work:${second.id}`,
    ]);
    const did = landed[2]?.row;
    expect(did?.kind === "work" && did.words).toMatchObject({
      tone: "done",
      lead: "Explored a.ts",
    });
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
      version: 1,
      latest: 1,
    };
    const canvas2: CanvasView = { ...canvas1, version: 2, latest: 2 };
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
      runs: [r0],
      inbox: [],
      held: false,
      unsent: [],
      parent: undefined,
      earlier: false,
      unread: undefined,
      compacting: false,
      fresh: true,
    });
    const itemsB = select({
      turns: viewsB,
      runs: [r0],
      inbox: [],
      held: false,
      unsent: [],
      parent: undefined,
      earlier: false,
      unread: undefined,
      compacting: false,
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
      runs,
      inbox: [],
      held: false,
      unsent: [],
      parent: undefined,
      earlier: true,
      unread: "answer:entry_answer_1",
      compacting: false,
      fresh: true,
    });
    expect(withUnread1.map((item) => item.messageId)).toContain("unread");
    expect(withUnread1.map((item) => item.messageId)).toContain("earlier");

    const withUnread2 = select({
      turns: views,
      runs,
      inbox: [{ id: "entry_inbox_1", delivery: "queue", text: "queued msg" }],
      held: false,
      unsent: [],
      parent: undefined,
      earlier: false,
      unread: "answer:entry_answer_2",
      compacting: false,
      fresh: true,
    });
    expect(withUnread2.map((item) => item.messageId)).not.toContain("earlier");
    expect(withUnread2.map((item) => item.messageId)).toContain("inbox:entry_inbox_1");
    expect(withUnread2.find((item) => item.messageId === "prompt:entry_turn_0")).toBe(
      withUnread1.find((item) => item.messageId === "prompt:entry_turn_0"),
    );

    const cleared = select({
      turns: views,
      runs,
      inbox: [],
      held: false,
      unsent: [],
      parent: undefined,
      earlier: false,
      unread: undefined,
      compacting: false,
      fresh: true,
    });
    expect(cleared.map((item) => item.messageId)).not.toContain("unread");
    expect(cleared.map((item) => item.messageId)).not.toContain("inbox:entry_inbox_1");
  });
});

describe("what waits, and what an agent says by itself", () => {
  const turn = makeTurn(0);

  function rows({
    turns = [turn],
    runs = [makeRun(0)],
    steps = [],
    ...source
  }: Partial<Omit<TranscriptSource, "turns">> & {
    turns?: readonly ChatsTurn[];
    steps?: readonly ChatsStep[];
  }) {
    const work = buildWork(turns, new Map([[turn.id, steps]]));

    return createTranscriptItems()({
      turns: transcriptTurns({ turns, runs, work, live: undefined }),
      runs,
      inbox: [],
      held: false,
      unsent: [],
      parent: undefined,
      earlier: false,
      unread: undefined,
      compacting: false,
      fresh: true,
      ...source,
    }).map((item) => item.row);
  }

  const said = (id: string, seconds: number, extra: Partial<ChatsStep> = {}) =>
    makeStep(`entry_${id}:0`, seconds, {
      entry: `entry_${id}`,
      kind: "text",
      text: id,
      started_at: at(seconds - 1),
      ...extra,
    });
  const answers = (shown: ReturnType<typeof rows>) =>
    shown.flatMap((row) => (row.kind === "answer" ? [row] : []));

  it("keeps the last reply of each run that joined the turn, and hides what each said on the way", () => {
    const goesOn = {
      ...turn,
      run: "run_2",
      answer: { id: "entry_done", text: "done", created_at: at(50), sequence: "50" },
    };
    const shown = rows({
      turns: [goesOn],
      runs: [
        makeRun(0),
        { ...makeRun(1), created_at: at(20) },
        { ...makeRun(2), created_at: at(40) },
        { ...makeRun(3), created_at: at(90) },
      ],
      steps: [
        said("looking", 2),
        makeStep("read", 3),
        said("report", 10, { clipped: 9000 }),
        said("second", 25),
        said("wait", 42),
        makeStep("again", 45),
        said("done", 50),
      ],
    });

    expect(answers(shown)).toMatchObject([
      { text: "report", cut: { entry: "entry_report", part: 0 } },
      { text: "second", cut: undefined },
      { text: "done" },
    ]);
  });

  const nativeQuestion = makeStep("call:ask", 3, {
    name: "ask_question",
    label: "ask_question",
    tool: undefined,
    input: {
      questions: [{ question: "Which branch?", options: ["main", "dev"], is_multi_select: false }],
    },
    result: "entry_result",
    outcome: "unknown",
  });

  it("shows a finished question without a reply as asked, even when its input is missing", () => {
    const turns = [makeTurn(0, { answer: undefined })];
    const asked = { tone: "done", lead: "Asked a question" };
    expect(rows({ turns, steps: [nativeQuestion] }).slice(2)).toMatchObject([
      { kind: "work", words: { ...asked, detail: "· Which branch?" } },
    ]);
    const clipped = { ...nativeQuestion, input: undefined };
    expect(rows({ turns, steps: [clipped] }).slice(2)).toMatchObject([
      { kind: "work", words: { ...asked, detail: undefined } },
    ]);
  });

  it("keeps the explanation instead of an empty reply status when a native question has no known result", () => {
    const shown = rows({
      turns: [makeTurn(0, { answer: undefined })],
      steps: [said("why", 2, { text: "Both branches contain the fix." }), nativeQuestion],
    });

    expect(shown.slice(2)).toMatchObject([
      {
        kind: "answer",
        text: "Both branches contain the fix.",
        activity: turn.id,
        streaming: false,
      },
    ]);
  });

  it("keeps the explanation before an answered question and the final reply, not ordinary updates", () => {
    const shown = rows({
      steps: [
        said("looking", 2),
        makeStep("read", 3),
        said("why", 5, { text: "Both branches contain the fix." }),
        makeStep("call:ask", 6, {
          name: "question",
          label: "question",
          tool: { kind: "ask", title: "Ask" },
          input: { questions: [{ header: "Branch", question: "Which branch?" }] },
          result: "entry_result",
          text: "Which branch?: main",
        }),
        said("answer_0", 10, { text: "Answer 0" }),
      ],
    });

    expect(shown.slice(2)).toMatchObject([
      { kind: "answer", text: "Both branches contain the fix." },
      { kind: "answer", text: "Answer 0", activity: turn.id, fork: "entry_answer_0" },
    ]);
  });

  it("still reports a completed run with only an update and an ordinary tool as having no reply", () => {
    const shown = rows({
      turns: [makeTurn(0, { answer: undefined })],
      steps: [said("looking", 2), makeStep("read", 3, { outcome: "unknown" })],
    });

    expect(shown.slice(2)).toMatchObject([
      { kind: "work", words: { lead: "Finished without a reply" } },
    ]);
  });

  it("shows a waiting report as one, not as the owner's message, and says when it lands", () => {
    const inbox: StoreItem[] = [
      { id: "entry_r", delivery: "steer", text: "Found it", from: "chat_child", end: "failed" },
      {
        id: "entry_j",
        delivery: "steer",
        text: "",
        job: { id: "term_1", command: "make" },
        end: "completed",
      },
    ];

    expect(rows({ inbox }).slice(-2)).toMatchObject([
      { kind: "relayed", from: "chat_child", end: "failed", note: "Lands at the next response" },
      { kind: "marker", text: "Job finished: make · Lands at the next response" },
    ]);
    expect(rows({ inbox, held: true }).slice(-2)).toMatchObject([
      { kind: "relayed", note: "Held until your next message" },
      { kind: "marker", text: "Job finished: make · Held until your next message" },
    ]);
  });

  it("shows what an agent sent its subagent as the agent's, and the rest as the owner's", () => {
    const model = { provider: "anthropic", id: "claude-opus" };
    const sent_by = { chat: "chat_parent" as const, model };
    const turns = [makeTurn(0, { sent_by }), makeTurn(1), makeTurn(2, { sent_by })];
    const inbox: StoreItem[] = [
      { id: "entry_p", delivery: "steer", text: "Also the tests", sent_by },
      { id: "entry_o", delivery: "steer", text: "And the docs" },
    ];
    const shown = rows({
      turns,
      runs: turns.map((_, i) => makeRun(i)),
      inbox,
      parent: "chat_parent",
    });

    expect(shown.filter((row) => row.kind === "parent" || row.kind === "user")).toMatchObject([
      { kind: "parent", text: "Prompt 0", parent: "chat_parent", model },
      { kind: "user", text: "Prompt 1" },
      { kind: "parent", text: "Prompt 2", model },
      { kind: "parent", text: "Also the tests", model, note: "Lands at the next response" },
      { kind: "user", text: "And the docs" },
    ]);
  });

  it("takes a task no sender is recorded for as the parent's once the chat's start has loaded", () => {
    const first = (earlier: boolean) =>
      rows({ parent: "chat_parent", earlier }).find((row) => row.id === "prompt:entry_turn_0");

    expect(first(true)?.kind).toBe("user");
    expect(first(false)?.kind).toBe("parent");
  });

  it("gives a report that landed without text its row", () => {
    const landed = makeTurn(1, { text: undefined, from: "chat_child", end: "completed" });

    expect(rows({ turns: [turn, landed], runs: [makeRun(0), makeRun(1)] })).toContainEqual(
      expect.objectContaining({ kind: "relayed", from: "chat_child", end: "completed" }),
    );
  });

  it("says why a failure holds the queue", () => {
    const inbox = [{ id: "entry_q", text: "Then lint", delivery: "queue" }] as const;
    const runs = [makeRun(0, "failed", { failure: "quota" })];

    expect(rows({ inbox, runs, held: true }).at(-1)).toMatchObject({
      delivery: { kind: "held", since: "Held since the quota ran out" },
    });
  });

  it("keeps a steer joining while the stop that sends it on goes, and holds what was queued", () => {
    const inbox: StoreItem[] = [
      { id: "entry_s", delivery: "steer", text: "Also the tests" },
      { id: "entry_q", delivery: "queue", text: "Then lint" },
    ];
    const deliveries = (extra: Partial<ChatsRunView>) =>
      rows({ inbox, runs: [makeRun(0, "stopping", extra)], held: true })
        .slice(-2)
        .map((row) => (row.kind === "user" ? row.delivery.kind : row.kind));

    expect(deliveries({ steers_free: true })).toEqual(["joining", "held"]);
    expect(deliveries({})).toEqual(["held", "held"]);
  });

  it("holds a queued message in a held chat", () => {
    const inbox: StoreItem[] = [{ id: "entry_q", delivery: "queue", text: "Then", clipped: 9000 }];

    expect(rows({ inbox, held: true }).at(-1)).toMatchObject({
      delivery: { kind: "held" },
      clipped: 9000,
    });
  });

  it("says the chat is being summarized, and that a message sent meanwhile joins", () => {
    const shown = rows({
      runs: [makeRun(0), makeRun(1, "running")],
      compacting: true,
      inbox: [{ id: "entry_s", delivery: "steer", text: "And this" }],
    });

    expect(shown.slice(-2)).toMatchObject([
      { kind: "marker", text: "Summarizing chat context…" },
      { kind: "user", delivery: { kind: "joining" } },
    ]);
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
