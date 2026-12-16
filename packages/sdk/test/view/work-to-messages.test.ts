import type { ChatsStep } from "../../src/server/client.ts";
import { expect, test } from "vitest";
import { stepGroupFacts } from "../../src/view/group-headline.ts";
import { displayTranscriptParts } from "../../src/view/turn-parts.ts";
import { clippedTexts, entryText } from "../../src/view/whole-text.ts";
import { runFailure, stepMessages, toolClass } from "../../src/view/work-to-messages.ts";

function tool(name: string, extra: Partial<ChatsStep> = {}): ChatsStep {
  return {
    key: `call:${name}`,
    entry: "entry_1",
    created_at: "2026-12-11T16:58:01.000Z",
    kind: "tool",
    name,
    ...extra,
  };
}

test.each<[string, ChatsStep, ReturnType<typeof toolClass>]>([
  [
    "the server's shell reads its command",
    tool("shell", { tool: { kind: "shell" }, input: { command: "pnpm test" } }),
    { kind: "shell", command: "pnpm test" },
  ],
  [
    "an old engine's bash keeps its description",
    tool("bash", { input: { command: "ls", description: "List the repo" } }),
    { kind: "shell", command: "ls", description: "List the repo" },
  ],
  [
    "an old engine's write is an edit of its path",
    tool("write", { input: { path: "src/a.ts", content: "x" } }),
    { kind: "edit", path: "src/a.ts" },
  ],
  [
    "a cut-short input falls back to the label",
    tool("edit", { tool: { kind: "edit" }, label: "edit src/b.ts" }),
    { kind: "edit", path: "src/b.ts" },
  ],
  [
    "a cut-short edit reads the file its result wrote before its label",
    tool("edit", {
      tool: { kind: "edit" },
      label: 'edit {"new":"…',
      edits: [{ path: "/repo/x.ts", status: "added", added: 1, removed: 0 }],
    }),
    { kind: "edit", path: "/repo/x.ts" },
  ],
  [
    "a cut-short command reads it from the label",
    tool("shell", { tool: { kind: "shell" }, label: "$ pnpm test" }),
    { kind: "shell", command: "pnpm test" },
  ],
  [
    "a search tool reads as a search when it names its pattern",
    tool("find_text", { tool: { kind: "search" }, input: { pattern: "foo" } }),
    { kind: "search", query: "foo", files: false },
  ],
  [
    "a search that names no pattern reads by its title",
    tool("find_text", { tool: { kind: "search", title: "Find text" }, input: {} }),
    { kind: "custom", label: "Find text" },
  ],
  [
    "a tool whose words name a subject reads it from the input",
    tool("Skill", { input: { skill: "unslop" } }),
    { kind: "custom", label: "Skill", detail: "unslop" },
  ],
  [
    "an old create is a delegate that creates its child",
    tool("create", { label: "create: Restructure the plugins\nmore", child: "chat_child" }),
    { kind: "delegate", role: "create", title: "Restructure the plugins", child: "chat_child" },
  ],
  [
    "a background delegate creates; a blocking one is a task",
    tool("delegate", { tool: { kind: "delegate" }, input: { task: "Check", background: true } }),
    { kind: "delegate", role: "create", title: "Check", child: null },
  ],
  [
    "a delegate is named by its title, as the server names its chat",
    tool("delegate", {
      tool: { kind: "delegate" },
      input: { task: "Find how the legacy client backed off.\nReport it.", title: "Backoff" },
    }),
    { kind: "delegate", role: "task", title: "Backoff", child: null },
  ],
  [
    "a delegate without a title is named by its task's first line, cut as the server cuts it",
    tool("delegate", {
      tool: { kind: "delegate" },
      input: { task: `${"abcdefghi ".repeat(7)}\nand the rest` },
    }),
    { kind: "delegate", role: "task", title: `${"abcdefghi ".repeat(6).trim()}…`, child: null },
  ],
  [
    "an await names the subagent it waits on before its step links it",
    tool("await", { tool: { kind: "delegate" }, input: { chat: "chat_child" } }),
    { kind: "delegate", role: "await", title: null, child: "chat_child" },
  ],
  [
    "an MCP tool reads as its title in its server",
    tool("mcp__paper__get_screenshot", { tool: { kind: "other", extension: "mcp__paper" } }),
    { kind: "custom", label: "paper: get_screenshot" },
  ],
  [
    "a canvas preview reads as previewing, with no title to draw",
    tool("canvas_preview", {
      tool: { kind: "render", extension: "canvas" },
      input: { source: "x" },
    }),
    { kind: "custom", label: "Previewing canvas" },
  ],
  [
    "a list with no path lists the chat's folder, as the server does",
    tool("list", { tool: { kind: "list", title: "List" }, input: { limit: 20 } }),
    { kind: "list", path: "." },
  ],
  [
    "a read with no path is no read of the chat's folder",
    tool("read", { tool: { kind: "read", title: "Read" } }),
    { kind: "custom", label: "Read" },
  ],
  [
    "a tool with no words of its own reads by its extension's title",
    tool("deploy_preview", { tool: { kind: "other", title: "Deploy preview", extension: "ship" } }),
    { kind: "custom", label: "Deploy preview" },
  ],
  [
    "a tool with words of its own keeps its name, which finds them",
    tool("thread_start", { tool: { kind: "other", title: "Start chat" } }),
    { kind: "custom", label: "thread_start" },
  ],
  ["an unknown tool keeps its name", tool("grep"), { kind: "custom", label: "grep" }],
  [
    "a script reads as the codemode card's class, whatever its tool is named",
    tool("run_js", { tool: { kind: "script", title: "Script", extension: "codemode" } }),
    { kind: "custom", label: "codemode" },
  ],
])("%s", (_name, step, expected) => {
  expect(toolClass(step)).toEqual(expected);
});

test("the browser tool's call reads as its action, from its input or, when that was left out, its label", () => {
  const messages = stepMessages({
    steps: [
      tool("browser", { key: "call:b1", input: { action: "type", ref: "e1", text: "hi" } }),
      tool("browser", { key: "call:b2", label: "browser evaluate" }),
    ],
    live: [],
    answer: undefined,
    run: "completed",
  });

  expect(
    messages.map(
      (message) => message.partKind === "tool" && [message.state.name, message.state.args],
    ),
  ).toEqual([
    ["browser_type", { ref: "e1", text: "hi" }],
    ["browser_evaluate", null],
  ]);
});

test("a call left open by the owner's stop reads as stopped, and a clipped result is elided", () => {
  const [cut, clipped] = stepMessages({
    steps: [
      tool("shell", {
        tool: { kind: "shell" },
        input: { command: "sleep 60" },
        outcome: "unknown",
      }),
      tool("bash", { input: { command: "ls" }, result: "entry_2", outcome: "ok", clipped: 9000 }),
    ],
    live: [],
    answer: undefined,
    run: "stopped",
  });

  expect(cut?.partKind === "tool" && cut.state.phase === "settled" && cut.state.outcome).toEqual({
    kind: "stopped",
  });
  expect(clipped?.partKind === "tool" && [clipped.elided, clipped.result]).toEqual([
    true,
    "entry_2",
  ]);
});

test("a script's calls become its nested messages, settled, failed or still running", () => {
  const calls = (run: "running" | "stopped") =>
    stepMessages({
      steps: [
        tool("codemode", {
          tool: { kind: "script", title: "Script", extension: "codemode" },
          input: { code: "return 1" },
          calls: [
            {
              id: "toolu_1:0",
              name: "mcp__paper__get_selection",
              label: "mcp__paper__get_selection",
              tool: { kind: "other", title: "Get selection", extension: "mcp__paper" },
              input: { frame: "a" },
              outcome: "ok",
              created_at: "2026-12-11T16:58:02.000Z",
            },
            {
              id: "toolu_1:1",
              name: "shell",
              label: "$ exit 3",
              tool: { kind: "shell", title: "Shell" },
              input: { command: "exit 3" },
              outcome: "error",
              text: "Exit code 3.",
              created_at: "2026-12-11T16:58:03.000Z",
            },
            {
              id: "toolu_1:2",
              name: "shell",
              label: "$ sleep 9",
              tool: { kind: "shell", title: "Shell" },
              created_at: "2026-12-11T16:58:04.000Z",
            },
          ],
          more_calls: 4,
        }),
      ],
      live: [],
      answer: undefined,
      run,
    })[0];

  const running = calls("running");

  expect(running?.partKind === "tool" && running.moreCalls).toBe(4);
  expect(
    running?.partKind === "tool" &&
      running.calls?.map(({ id, state, status }) => ({
        id,
        class: state.class,
        phase: state.phase,
        outcome: state.phase === "settled" ? state.outcome : undefined,
        status: status.kind,
      })),
  ).toEqual([
    {
      id: "toolu_1:0",
      class: { kind: "custom", label: "paper: Get selection" },
      phase: "settled",
      outcome: { kind: "ok", content: [] },
      status: "settled",
    },
    {
      id: "toolu_1:1",
      class: { kind: "shell", command: "exit 3" },
      phase: "settled",
      outcome: { kind: "failed", message: "Exit code 3." },
      status: "settled",
    },
    {
      id: "toolu_1:2",
      class: { kind: "shell", command: "sleep 9" },
      phase: "running",
      outcome: undefined,
      status: "live",
    },
  ]);

  const stopped = calls("stopped");

  expect(stopped?.partKind === "tool" && stopped.calls?.[2]?.status).toEqual({
    kind: "failed",
    failure: { class: "aborted", message: "" },
  });
});

test("a step's times carry over: a thought from its first streamed text, a call to its result", () => {
  const messages = stepMessages({
    steps: [
      {
        key: "entry_1:0",
        entry: "entry_1",
        kind: "thinking",
        text: "Weighing it",
        created_at: "2026-12-11T16:58:09.000Z",
        started_at: "2026-12-11T16:58:01.000Z",
        ended_at: "2026-12-11T16:58:08.000Z",
      },
      tool("shell", {
        tool: { kind: "shell" },
        input: { command: "pnpm test" },
        created_at: "2026-12-11T16:58:09.000Z",
        ended_at: "2026-12-11T16:58:13.200Z",
        result: "entry_2",
        outcome: "ok",
      }),
      {
        key: "entry_3:0",
        entry: "entry_3",
        kind: "thinking",
        text: "Quiet",
        created_at: "2026-12-11T16:58:14.000Z",
      },
    ],
    live: [],
    answer: undefined,
    run: "completed",
  });

  expect(messages.map((message) => [message.at, message.status])).toEqual([
    [
      Date.parse("2026-12-11T16:58:01.000Z"),
      { kind: "settled", endedAt: Date.parse("2026-12-11T16:58:08.000Z") },
    ],
    [
      Date.parse("2026-12-11T16:58:09.000Z"),
      { kind: "settled", endedAt: Date.parse("2026-12-11T16:58:13.200Z") },
    ],
    [Date.parse("2026-12-11T16:58:14.000Z"), { kind: "settled", endedAt: undefined }],
  ]);
});

test("a tool its engine runs before saving the call shows as running by name, until its step lands", () => {
  const live = [
    { id: "t1", kind: "text" as const, text: "Running the tests." },
    {
      id: "exec-1",
      kind: "tool" as const,
      text: "ok 3",
      name: "shell",
      label: "$ make test",
      tool: { kind: "shell" as const, title: "Shell" },
      input: { command: "make test" },
    },
    { id: "plain-1", kind: "tool" as const, text: "output of a saved call" },
  ];

  const running = stepMessages({ steps: [], live, answer: undefined, run: "running" });

  expect(running.map((message) => message.id)).toEqual(["t1", "call:exec-1"]);
  expect(running[1]).toMatchObject({
    partKind: "tool",
    status: { kind: "live" },
    state: {
      phase: "running",
      class: { kind: "shell", command: "make test" },
      progress: { text: "ok 3" },
    },
  });

  const saved = stepMessages({
    steps: [tool("shell", { key: "call:exec-1", input: { command: "make test" } })],
    live,
    answer: undefined,
    run: "running",
  });

  expect(saved.filter((message) => message.id === "call:exec-1")).toHaveLength(1);
});

test("a thought the server cut short is read whole, and takes its title from the whole text", () => {
  const whole = `**Following pinned chats**\n\n${"The pager replaces the list. ".repeat(90)}\n\n**Checking pinned chat order**\n\nNewer copies win.`;
  const steps: ChatsStep[] = [
    {
      key: "entry_1:0",
      entry: "entry_1",
      created_at: "2026-12-11T16:58:01.000Z",
      kind: "thinking",
      text: whole.slice(0, 2048),
      clipped: whole.length,
    },
    {
      key: "entry_1:1",
      entry: "entry_1",
      created_at: "2026-12-11T16:58:01.000Z",
      kind: "text",
      text: "short",
    },
    {
      key: "entry_3:0",
      entry: "entry_3",
      created_at: "2026-12-11T16:58:03.000Z",
      kind: "text",
      text: "the answer, cut",
      clipped: 40_000,
    },
  ];
  const headline = (texts?: ReadonlyMap<string, string>) => {
    const [group] = displayTranscriptParts(
      stepMessages({ steps, live: [], answer: "entry_3", run: "completed", whole: texts }),
    );

    return group?.kind === "step" ? stepGroupFacts(group.messages, false).line.verb : undefined;
  };

  const clipped = clippedTexts(
    [
      {
        id: "entry_0",
        run: "run_1",
        created_at: "2026-12-11T16:58:00.000Z",
        sequence: "1",
        work: {},
        steps: [],
        answer: {
          id: "entry_3",
          created_at: "2026-12-11T16:58:03.000Z",
          text: "the answer, cut",
          clipped: 40_000,
        },
      },
    ],
    new Map([["entry_0", { status: "ready", data: { steps } }]]),
  );

  expect(clipped).toEqual([
    { key: "entry_1:0", entry: "entry_1", part: 0 },
    { key: "entry_3", entry: "entry_3", part: undefined },
  ]);
  expect(headline()).toBe("Following pinned chats");

  const read = {
    id: "entry_1",
    run: "run_1",
    number: 1,
    created_at: "2026-12-11T16:58:01.000Z",
    message: {
      role: "assistant" as const,
      parts: [
        { type: "thinking" as const, text: whole },
        { type: "text" as const, text: "short" },
        { type: "text" as const, text: "and more" },
      ],
    },
  };

  expect(headline(new Map([["entry_1:0", entryText(read, 0)]]))).toBe("Checking pinned chat order");
  expect(entryText(read, undefined)).toBe("short\n\nand more");
});

test("a quota failure carries when the provider said it resets", () => {
  expect(
    runFailure({
      status: "failed",
      error: "usage limit",
      failure: "quota",
      resets_at: "2031-01-02T03:04:05Z",
    }),
  ).toEqual({ class: "quota", message: "usage limit", resetsAt: Date.UTC(2031, 0, 2, 3, 4, 5) });
  expect(runFailure({ status: "failed", error: "usage limit", failure: "quota" })).toEqual({
    class: "quota",
    message: "usage limit",
  });
});
