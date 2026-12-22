import type { ChatsStep } from "../../src/server/client.ts";
import { expect, test } from "vitest";
import { stepGroupFacts } from "../../src/view/group-headline.ts";
import { turnGroups } from "../../src/view/turn-groups.ts";
import { clippedTexts, entryText } from "../../src/view/whole-text.ts";
import { runFailure, turnParts, toolClass } from "../../src/view/step-parts.ts";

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

test("a kind of step from a newer server says it needs an update, and the steps around it stay", () => {
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- a newer server sends kinds these types don't have
  const newer = { ...tool("next"), kind: "hologram" } as unknown as ChatsStep;
  const parts = turnParts({
    steps: [tool("shell"), newer],
    live: [],
    answer: undefined,
    run: "completed",
  });

  expect(parts).toMatchObject([
    { kind: "tool", name: "shell" },
    { kind: "tool", class: { name: "Unsupported", detail: "Update Nyte to see this step" } },
  ]);
});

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
    { kind: "custom", name: "Find text", verbs: { running: "Find text", past: "Find text" } },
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
    { kind: "mcp", server: "paper", title: "get_screenshot" },
  ],
  [
    "an older chat's MCP tool reads its server from its extension too",
    tool("mcp_paper_get_selection", {
      tool: { kind: "other", title: "Get selection", extension: "mcp_paper" },
    }),
    { kind: "mcp", server: "paper", title: "Get selection" },
  ],
  [
    "an MCP tool no extension presents reads its server and title from its name",
    tool("mcp__linear__list_issues"),
    { kind: "mcp", server: "linear", title: "list_issues" },
  ],
  [
    "a canvas preview reads as previewing, with no title to draw",
    tool("canvas_preview", {
      tool: { kind: "render", extension: "canvas" },
      input: { source: "x" },
    }),
    {
      kind: "custom",
      name: "canvas_preview",
      verbs: { running: "Previewing canvas", past: "Previewed canvas" },
    },
  ],
  [
    "a list with no path lists the chat's folder, as the server does",
    tool("list", { tool: { kind: "list", title: "List" }, input: { limit: 20 } }),
    { kind: "list", path: "." },
  ],
  [
    "a read whose input hasn't come is pending, not a read of the chat's folder",
    tool("read", { tool: { kind: "read", title: "Read" } }),
    { kind: "pending", tool: "read" },
  ],
  [
    "a tool with words of its own reads by them, and is named by its title",
    tool("thread_start", { tool: { kind: "other", title: "Start chat" } }),
    {
      kind: "custom",
      name: "Start chat",
      verbs: { running: "Starting chat", past: "Started chat" },
    },
  ],
  [
    "a script reads as the codemode card's class, whatever its tool is named",
    tool("run_js", { tool: { kind: "script", title: "Script", extension: "codemode" } }),
    { kind: "script" },
  ],
])("%s", (_name, step, expected) => {
  expect(toolClass(step)).toEqual(expected);
});

test("the browser tool's call reads as its action, from its input or, when that was left out, its label", () => {
  const parts = turnParts({
    steps: [
      tool("browser", { key: "call:b1", input: { action: "type", ref: "e1", text: "hi" } }),
      tool("browser", { key: "call:b2", label: "browser evaluate" }),
    ],
    live: [],
    answer: undefined,
    run: "completed",
  });

  expect(parts.map((part) => part.kind === "tool" && [part.name, part.args])).toEqual([
    ["browser_type", { ref: "e1", text: "hi" }],
    ["browser_evaluate", null],
  ]);
});

test("a call left open by the owner's stop reads as stopped", () => {
  const [cut] = turnParts({
    steps: [
      tool("shell", {
        tool: { kind: "shell" },
        input: { command: "sleep 60" },
        outcome: "unknown",
      }),
    ],
    live: [],
    answer: undefined,
    run: "stopped",
  });

  expect(cut?.kind === "tool" && cut.phase).toBe("stopped");
});

test("a script's calls become its nested parts, settled, failed or still running", () => {
  const calls = (run: "running" | "stopped") =>
    turnParts({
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

  expect(
    running?.kind === "tool" &&
      running.calls?.map((call) => ({
        id: call.id,
        class: call.class,
        phase: call.phase,
        output: call.output,
      })),
  ).toEqual([
    {
      id: "toolu_1:0",
      class: { kind: "mcp", server: "paper", title: "Get selection" },
      phase: "ok",
      output: "",
    },
    {
      id: "toolu_1:1",
      class: { kind: "shell", command: "exit 3" },
      phase: "failed",
      output: "Exit code 3.",
    },
    {
      id: "toolu_1:2",
      class: { kind: "shell", command: "sleep 9" },
      phase: "running",
      output: "",
    },
  ]);

  const stopped = calls("stopped");

  expect(stopped?.kind === "tool" && stopped.calls?.[2]?.phase).toBe("stopped");
});

test("a step's times carry over: a thought from its first streamed text, a call to its result", () => {
  const parts = turnParts({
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

  expect(parts.map((part) => [part.at, part.endedAt])).toEqual([
    [Date.parse("2026-12-11T16:58:01.000Z"), Date.parse("2026-12-11T16:58:08.000Z")],
    [Date.parse("2026-12-11T16:58:09.000Z"), Date.parse("2026-12-11T16:58:13.200Z")],
    [Date.parse("2026-12-11T16:58:14.000Z"), undefined],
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

  const running = turnParts({ steps: [], live, answer: undefined, run: "running" });

  expect(running.map((part) => part.id)).toEqual(["t1", "call:exec-1"]);
  expect(running[1]).toMatchObject({
    kind: "tool",
    phase: "running",
    class: { kind: "shell", command: "make test" },
    output: "ok 3",
  });

  const saved = turnParts({
    steps: [tool("shell", { key: "call:exec-1", input: { command: "make test" } })],
    live,
    answer: undefined,
    run: "running",
  });

  expect(saved.filter((part) => part.id === "call:exec-1")).toHaveLength(1);
});

test("a script its engine runs before saving it shows the subagents it started", () => {
  const parts = turnParts({
    steps: [],
    live: [
      {
        id: "exec_1",
        kind: "tool",
        text: "",
        name: "codemode",
        calls: [
          {
            id: "exec_1:0",
            name: "delegate",
            label: "delegate: Count",
            child: "chat_2",
            created_at: "2026-12-11T16:58:01.000Z",
          },
        ],
      },
    ],
    answer: undefined,
    run: "running",
  });

  expect(parts).toMatchObject([
    { calls: [{ phase: "running", class: { kind: "delegate", child: "chat_2" } }] },
  ]);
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
    const [group] = turnGroups(
      turnParts({ steps, live: [], answer: "entry_3", run: "completed", whole: texts }),
    );

    return group?.kind === "step" ? stepGroupFacts(group.parts, false).line.verb : undefined;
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
