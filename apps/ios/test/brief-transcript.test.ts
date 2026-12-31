import { describe, expect, it } from "vitest";
import type {
  CanvasView,
  ChatsLive,
  ChatsRunView,
  ChatsStep,
  ChatsTurn,
  IdEntry,
} from "@nyte-ai/sdk/server";
import { transcriptTurns } from "@nyte-ai/sdk/view";
import { callAgent } from "../src/chat/agent-status.ts";
import { createTranscriptItems } from "../src/chat/transcript-items.ts";

const AT = "2026-03-01T10:00:00.000Z";
const LONG = "x".repeat(2048);

function at(seconds: number): string {
  return new Date(Date.parse(AT) + seconds * 1000).toISOString();
}

function tool(key: string, seconds: number, fields: Partial<ChatsStep>): ChatsStep {
  return {
    key: `call:${key}`,
    entry: `entry_${key}`,
    kind: "tool",
    created_at: at(seconds),
    sequence: String(seconds),
    ...fields,
  };
}

function said(key: string, kind: "text" | "thinking", seconds: number, text: string): ChatsStep {
  return {
    key: `entry_${key}:0`,
    entry: `entry_${key}`,
    kind,
    text,
    created_at: at(seconds),
    started_at: at(seconds - 1),
    ended_at: at(seconds),
    sequence: String(seconds),
  };
}

function settled(seconds: number): Partial<ChatsStep> {
  return { result: `entry_result_${String(seconds)}`, ended_at: at(seconds) };
}

function busySteps(answer: IdEntry): ChatsStep[] {
  return [
    said("t1", "thinking", 2, "**Reading the code**\n\nFirst the store."),
    said("t1b", "text", 3, "Let me look at the store first."),
    tool("read1", 4, {
      name: "read",
      label: "read /repo/store.go",
      tool: { kind: "read", title: "Read" },
      input: { path: "/repo/store.go" },
      text: LONG,
      clipped: 9000,
      outcome: "ok",
      ...settled(5),
    }),
    tool("edit1", 6, {
      name: "edit",
      label: "edit /repo/store.go",
      tool: { kind: "edit", title: "Edit" },
      text: "edited",
      outcome: "ok",
      edits: [{ path: "/repo/store.go", status: "modified", added: 3, removed: 1 }],
      ...settled(7),
    }),
    tool("script1", 8, {
      name: "codemode",
      label: "codemode",
      tool: { kind: "script", title: "Script" },
      input: { code: "await tools.delegate({ task: 'look around' })" },
      text: "done",
      outcome: "ok",
      calls: [
        {
          id: "script1:0",
          name: "shell",
          label: "$ ls",
          tool: { kind: "shell", title: "Shell" },
          input: { command: "ls" },
          outcome: "ok",
          created_at: at(8),
        },
        {
          id: "script1:1",
          name: "delegate",
          label: "delegate: look around",
          tool: { kind: "delegate", title: "Delegate" },
          input: { task: "look around" },
          outcome: "ok",
          child: "chat_nested",
          created_at: at(9),
        },
      ],
      more_calls: 4,
      ...settled(10),
    }),
    tool("task1", 11, {
      name: "delegate",
      label: "delegate: Review the paging",
      tool: { kind: "delegate", title: "Delegate" },
      input: { task: "Review the paging\nand the cursor", title: "Review the paging" },
      child: "chat_task",
      text: "The paging is fine.",
      outcome: "ok",
      ...settled(20),
    }),
    tool("bg1", 21, {
      name: "delegate",
      label: "delegate: Watch the build",
      tool: { kind: "delegate", title: "Delegate" },
      input: { task: "Watch the build", background: true },
      child: "chat_bg",
      text: "Started chat_bg",
      outcome: "ok",
      ...settled(22),
    }),
    tool("canvas1", 23, {
      name: "canvas_render",
      label: "canvas_render Paging",
      tool: { kind: "render", title: "Canvas" },
      input: { title: "Paging" },
      text: "rendered",
      outcome: "ok",
      ...settled(24),
    }),
    tool("shot1", 25, {
      name: "shot",
      label: "shot",
      tool: { kind: "other", title: "Screenshot", extension: "shots" },
      text: "Took a screenshot.",
      outcome: "ok",
      images: [{ path: "chat_1/page.png", name: "page.png", mime: "image/png", size: 1024 }],
      ...settled(26),
    }),
    tool("fail1", 27, {
      name: "shell",
      label: "$ go test ./...",
      tool: { kind: "shell", title: "Shell" },
      input: { command: "go test ./..." },
      text: `FAIL\n${LONG}`,
      outcome: "error",
      ...settled(28),
    }),
    {
      key: "entry_compaction",
      entry: "entry_compaction",
      kind: "compaction",
      text: "What came before: the paging.",
      created_at: at(29),
    },
    said(answer.replace("entry_", ""), "text", 31, "The page holds the turn now."),
  ];
}

function brief(step: ChatsStep): ChatsStep {
  if (step.kind !== "tool") return step;
  const delegating = (step.calls ?? []).filter((call) => call.tool?.kind === "delegate");

  return {
    ...step,
    text: undefined,
    clipped: undefined,
    edits: undefined,
    more_edits: undefined,
    images: undefined,
    calls: delegating.length === 0 ? undefined : delegating,
    more_calls: undefined,
  };
}

function briefLive(live: ChatsLive): ChatsLive {
  return {
    ...live,
    items: live.items.map((item) =>
      item.kind === "thinking" || item.kind === "tool"
        ? { ...item, text: "", offset: undefined }
        : item,
    ),
  };
}

function turn(
  id: IdEntry,
  run: string,
  seconds: number,
  extra: Partial<ChatsTurn> = {},
): ChatsTurn {
  return {
    id,
    run,
    text: `prompt ${id}`,
    created_at: at(seconds),
    sequence: String(seconds),
    work: { steps: 12, calls: 8, failed: 1 },
    steps: [],
    ...extra,
  };
}

function run(id: string, status: ChatsRunView["status"], extra: Partial<ChatsRunView> = {}) {
  return { id, status, created_at: AT, ...extra } satisfies ChatsRunView;
}

const CANVASES = new Map<string, CanvasView>([
  [
    "canvas1",
    { canvas: "canvas_1", call: "canvas1", title: "Paging", runtime: 1, version: 1, latest: 1 },
  ],
]);

function drawn(
  turns: readonly ChatsTurn[],
  runs: readonly ChatsRunView[],
  steps: ReadonlyMap<IdEntry, readonly ChatsStep[]>,
  live: ChatsLive | undefined,
) {
  const views = transcriptTurns({
    turns,
    runs,
    work: new Map(
      [...steps].map(([id, held]) => [id, { status: "ready" as const, data: { steps: held } }]),
    ),
    live,
    canvases: CANVASES,
  });
  const items = createTranscriptItems()({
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

  return {
    rows: items.map(({ row, afterWork }) =>
      row.kind === "agents"
        ? {
            afterWork,
            kind: row.kind,
            id: row.id,
            agents: row.calls.map((call) => callAgent(call, [], false)),
          }
        : { afterWork, ...row },
    ),
    workedMs: views.map((view) => view.workedMs),
    replies: views.map((view) => view.replies),
  };
}

function both(
  turns: readonly ChatsTurn[],
  runs: readonly ChatsRunView[],
  steps: Record<IdEntry, ChatsStep[]>,
  live?: ChatsLive,
) {
  const full = new Map(Object.entries(steps));
  const briefly = new Map(Object.entries(steps).map(([id, held]) => [id, held.map(brief)]));

  return {
    full: drawn(turns, runs, full, live),
    brief: drawn(turns, runs, briefly, live === undefined ? undefined : briefLive(live)),
  };
}

describe("the transcript drawn from brief steps", () => {
  it("is the one full steps draw for settled turns, a stopped one among them", () => {
    const answered = "entry_answer";
    const turns = [
      turn("entry_turn_1", "run_1", 1, {
        answer: { id: answered, text: "The page holds the turn now.", created_at: at(31) },
      }),
      turn("entry_turn_2", "run_2", 40),
    ];
    const runs = [run("run_1", "completed"), run("run_2", "stopped", { error: "Stopped" })];
    const { full, brief: briefly } = both(turns, runs, {
      entry_turn_1: busySteps(answered),
      entry_turn_2: [
        tool("read2", 41, {
          name: "read",
          label: "read /repo/a.go",
          tool: { kind: "read", title: "Read" },
          input: { path: "/repo/a.go" },
          text: LONG,
          outcome: "ok",
          ...settled(42),
        }),
        tool("cut1", 43, {
          name: "shell",
          label: "$ make",
          tool: { kind: "shell", title: "Shell" },
          input: { command: "make" },
          text: "No result was saved for this call before its run ended.",
          outcome: "unknown",
          ...settled(44),
        }),
        tool("task2", 45, {
          name: "delegate",
          label: "delegate: Check the cursor",
          tool: { kind: "delegate", title: "Delegate" },
          input: { task: "Check the cursor" },
          child: "chat_cut",
        }),
      ],
    });

    expect(full.rows.map((row) => row.kind)).toEqual([
      "time",
      "user",
      "agents",
      "canvas",
      "summary",
      "answer",
      "user",
      "agents",
      "work",
    ]);
    expect(full.rows.find((row) => row.kind === "work")).toMatchObject({
      words: { detail: "· 2 tools didn't finish" },
    });
    expect(briefly).toEqual(full);
  });

  const working = [turn("entry_turn_1", "run_1", 1)];
  const going = [run("run_1", "running")];

  it("is the one full steps draw for the working turn, with the calls it runs now", () => {
    const { full, brief: briefly } = both(
      working,
      going,
      {
        entry_turn_1: [
          ...busySteps("entry_none").slice(0, -1),
          tool("read3", 50, {
            name: "read",
            label: "read /repo/cursor.go",
            tool: { kind: "read", title: "Read" },
            input: { path: "/repo/cursor.go" },
          }),
          tool("shell2", 51, {
            name: "shell",
            label: "$ go test ./chats/...",
            tool: { kind: "shell", title: "Shell" },
            input: { command: "go test ./chats/..." },
          }),
        ],
      },
      {
        run: "run_1",
        items: [
          { id: "thought", kind: "thinking", text: "Which file holds the cursor?" },
          { id: "shell2", kind: "tool", text: "ok 3 tests\n" },
        ],
      },
    );

    expect(full.rows.at(-1)).toMatchObject({
      kind: "work",
      words: { tone: "working", lead: "Exploring cursor.go, ran 1 command" },
    });
    expect(briefly).toEqual(full);
  });

  it("is the one full steps draw while the working turn writes, or runs a tool it hasn't saved", () => {
    const steps = { entry_turn_1: busySteps("entry_none").slice(0, -1) };
    const writing: ChatsLive = {
      run: "run_1",
      items: [
        { id: "thought", kind: "thinking", text: "Which file holds the cursor?" },
        { id: "said", kind: "text", text: "Reading the cursor next." },
      ],
    };
    const harness: ChatsLive = {
      run: "run_1",
      items: [
        {
          id: "harness1",
          kind: "tool",
          text: "package store",
          name: "Read",
          label: "Read /repo/cursor.go",
          tool: { kind: "read", title: "Read" },
          input: { path: "/repo/cursor.go" },
        },
      ],
    };

    const written = both(working, going, steps, writing);
    expect(written.full.rows.at(-1)).toMatchObject({ words: { lead: "Writing" } });
    expect(written.brief).toEqual(written.full);

    const ran = both(working, going, steps, harness);
    expect(ran.full.rows.at(-1)).toMatchObject({ words: { lead: "Exploring cursor.go" } });
    expect(ran.brief).toEqual(ran.full);
  });
});

describe("the transcript drawn from the steps a brief chat keeps of an ended turn", () => {
  const standIn = ({ key, entry, created_at, sequence }: ChatsStep, kind: "text" | "thinking") => ({
    key,
    entry,
    created_at,
    sequence,
    kind,
  });

  it("has the rows of the whole turn under the same ids, so none moves when it folds on screen", () => {
    const answered = "entry_answer";
    const whole = busySteps(answered).map(brief);
    const drawnInChat = new Set([
      "call:script1",
      "call:task1",
      "call:bg1",
      "call:canvas1",
      "entry_compaction",
    ]);
    const standingIn = new Set(["call:edit1", "call:fail1"]);
    const folded = whole.flatMap((step) => {
      if (drawnInChat.has(step.key)) return [step];
      if (step.entry === answered) return [standIn(step, "text")];

      return standingIn.has(step.key) ? [standIn(step, "thinking")] : [];
    });
    const turns = [
      turn("entry_turn_1", "run_1", 1, {
        answer: { id: answered, text: "The page holds the turn now.", created_at: at(31) },
      }),
      turn("entry_turn_2", "run_2", 40),
    ];
    const runs = [run("run_1", "completed"), run("run_2", "running")];
    const drawRows = (steps: readonly ChatsStep[]) =>
      drawn(turns, runs, new Map([["entry_turn_1", steps]]), undefined).rows;

    expect(folded).toHaveLength(8);
    expect(drawRows(folded)).toEqual(drawRows(whole));
    expect(drawRows(folded).find((row) => row.kind === "answer")).toMatchObject({
      activity: "entry_turn_1",
    });
  });
});

describe("the transcript shows what the agent writes between its tools until the run finishes", () => {
  const working = [turn("entry_turn_1", "run_1", 1)];
  const going = [run("run_1", "running")];
  const answers = (rows: readonly { kind: string; text?: string }[]) =>
    rows.filter((row) => row.kind === "answer").map((row) => row.text);
  const read = (key: string, seconds: number) =>
    tool(key, seconds, {
      name: "read",
      label: "read /repo/store.go",
      tool: { kind: "read", title: "Read" },
      input: { path: "/repo/store.go" },
      outcome: "ok",
      ...settled(seconds + 1),
    });
  const narrated = [
    said("t1", "text", 3, "Let me look at the store first."),
    read("read3", 4),
    said("t2", "text", 6, "The cursor is wrong, fixing it."),
    read("read4", 7),
  ];
  const updates = ["Let me look at the store first.", "The cursor is wrong, fixing it."];

  it("keeps each update while the run goes on, above the live line", () => {
    const { full, brief: briefly } = both(working, going, { entry_turn_1: narrated });

    expect(answers(full.rows)).toEqual(updates);
    expect(full.rows.at(-1)).toMatchObject({ kind: "work", words: { tone: "working" } });
    expect(briefly).toEqual(full);
  });

  it("keeps the updates above a message that joined the run, and what the agent did", () => {
    const { full } = both([...working, turn("entry_turn_2", "run_1", 20)], going, {
      entry_turn_1: narrated,
      entry_turn_2: [],
    });

    expect(full.rows.map((row) => row.kind)).toEqual([
      "time",
      "user",
      "answer",
      "answer",
      "work",
      "user",
      "work",
    ]);
  });

  it("keeps the updates of a run that stopped or failed", () => {
    for (const status of ["stopped", "failed"] as const) {
      const { full } = both(working, [run("run_1", status, { error: "Ended" })], {
        entry_turn_1: narrated,
      });

      expect(answers(full.rows)).toEqual(updates);
      expect(full.rows.at(-1)).toMatchObject({ kind: "work", words: { tone: status } });
    }
  });

  it("shows the reply while it streams after the tools", () => {
    const { full } = both(
      working,
      going,
      {
        entry_turn_1: [
          said("t1b", "text", 3, "Let me look at the store first."),
          tool("read3", 4, {
            name: "read",
            label: "read /repo/store.go",
            tool: { kind: "read", title: "Read" },
            input: { path: "/repo/store.go" },
            outcome: "ok",
            ...settled(5),
          }),
        ],
      },
      { run: "run_1", items: [{ id: "said", kind: "text", text: "The store holds it." }] },
    );

    expect(answers(full.rows)).toEqual(["Let me look at the store first.", "The store holds it."]);
  });
});
