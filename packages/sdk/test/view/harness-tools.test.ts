import type { ChatsStep } from "../../src/server/client.ts";
import { expect, test } from "vitest";
import { agentActivity } from "../../src/view/agent-activity.ts";
import { stepEntries } from "../../src/view/group-entries.ts";
import { stepGroupLine } from "../../src/view/group-headline.ts";
import { canonicalTool, planSteps } from "../../src/view/harness-tools.ts";
import { toolLineText, toolLineWords } from "../../src/view/tool-line-words.ts";
import { condensedCommand, showsTool } from "../../src/view/tool-words.ts";
import type { ToolTense } from "../../src/view/tool-words.ts";
import { stepMessages, toolClass } from "../../src/view/work-to-messages.ts";

const CWD = "/repo";

function step(name: string, input?: ChatsStep["input"], extra: Partial<ChatsStep> = {}): ChatsStep {
  return {
    key: `call:${name}-${String(Math.random())}`,
    entry: "entry_1",
    created_at: "2026-12-11T16:58:01.000Z",
    kind: "tool",
    name,
    ...(input === undefined ? {} : { input }),
    ...extra,
  };
}

function line(called: ChatsStep, tense: ToolTense = "past"): string {
  return toolLineText(toolLineWords(toolClass(called), tense, CWD));
}

const zsh = (script: string): string => `/bin/zsh -lc '${script}'`;

test.each<[string, ChatsStep, string]>([
  ["Bash runs its command", step("Bash", { command: "pnpm test" }), "Ran pnpm test"],
  ["Read reads its file_path", step("Read", { file_path: "/repo/src/app.ts" }), "Read src/app.ts"],
  [
    "Edit edits its file_path",
    step("Edit", { file_path: "/repo/src/app.ts", old_string: "a", new_string: "b" }),
    "Edited src/app.ts",
  ],
  [
    "Write edits its file_path",
    step("Write", { file_path: "/repo/a.md", content: "x" }),
    "Edited a.md",
  ],
  [
    "NotebookEdit edits its notebook_path",
    step("NotebookEdit", { notebook_path: "/repo/nb.ipynb", new_source: "x" }),
    "Edited nb.ipynb",
  ],
  [
    "Grep searches its pattern in its path",
    step("Grep", { pattern: "useState", path: "/repo/src", output_mode: "content" }),
    "Searched useState in src",
  ],
  ["Grep without a path searches alone", step("Grep", { pattern: "TODO" }), "Searched TODO"],
  ["Glob finds files", step("Glob", { pattern: "**/*.ts" }), "Found files **/*.ts"],
  ["LS lists its path", step("LS", { path: "/repo/src" }), "Listed src"],
  [
    "Task delegates by its description",
    step("Task", { description: "Review the diff", prompt: "Review it all", subagent_type: "x" }),
    "Delegated Review the diff",
  ],
  [
    "a background Agent creates its agent",
    step("Agent", { description: "Watch CI", prompt: "Watch it", run_in_background: true }),
    "Created Watch CI",
  ],
  [
    "WebFetch fetches a page",
    step("WebFetch", { url: "https://a.dev", prompt: "x" }),
    "Fetched page",
  ],
  ["WebSearch searches the web", step("WebSearch", { query: "react 19" }), "Searched web"],
  [
    "TodoWrite updates the plan",
    step("TodoWrite", { todos: [{ content: "a", status: "pending", activeForm: "A" }] }),
    "Updated plan",
  ],
  ["update_plan updates the plan", step("update_plan", { plan: [] }), "Updated plan"],
  ["ExitPlanMode proposes its plan", step("ExitPlanMode", { plan: "Do it" }), "Proposed plan"],
  ["Skill names its skill", step("Skill", { skill: "unslop" }), "Used skill unslop"],
  [
    "AskUserQuestion names its first question",
    step("AskUserQuestion", {
      questions: [
        { question: "Which one?", header: "Pick", options: [], multiSelect: false },
        { question: "And?", header: "More", options: [], multiSelect: false },
      ],
    }),
    "Asked Which one?",
  ],
  [
    "a Codex shell call runs the script its shell wraps",
    step("shell", { command: zsh("pnpm test"), cwd: CWD }, { tool: { kind: "shell" } }),
    "Ran pnpm test",
  ],
  [
    "a Codex shell call that read one file is a read",
    step(
      "shell",
      {
        command: zsh("sed -n 1,80p src/app.ts"),
        cwd: CWD,
        actions: [
          { type: "read", command: "sed -n 1,80p src/app.ts", name: "app.ts", path: "src/app.ts" },
          {
            type: "read",
            command: "sed -n 80,160p src/app.ts",
            name: "app.ts",
            path: "src/app.ts",
          },
        ],
      },
      { tool: { kind: "shell", title: "Shell" } },
    ),
    "Read src/app.ts",
  ],
  [
    "a Codex shell call that read two files stays a command",
    step("shell", {
      command: zsh("cat a.ts b.ts"),
      actions: [
        { type: "read", command: "cat a.ts", name: "a.ts", path: "a.ts" },
        { type: "read", command: "cat b.ts", name: "b.ts", path: "b.ts" },
      ],
    }),
    "Ran cat a.ts b.ts",
  ],
  [
    "a Codex shell call that listed files is a list, of its folder without a path",
    step("shell", { command: zsh("ls"), actions: [{ type: "listFiles", command: "ls" }] }),
    "Listed .",
  ],
  [
    "a Codex shell call that searched is a search",
    step("shell", {
      command: zsh("rg -n foo src"),
      actions: [{ type: "search", command: "rg -n foo src", query: "foo", path: "src" }],
    }),
    "Searched foo in src",
  ],
  [
    "a Codex shell call with an unknown action stays a command",
    step("shell", { command: zsh("make"), actions: [{ type: "unknown", command: "make" }] }),
    "Ran make",
  ],
  [
    "apply_patch edits its first file",
    step("apply_patch", {
      changes: [
        { path: "/repo/src/a.ts", kind: { type: "update" }, diff: "" },
        { path: "/repo/src/b.ts", kind: { type: "add" }, diff: "" },
      ],
    }),
    "Edited src/a.ts",
  ],
  ["view_image reads its image", step("view_image", { path: "/repo/shot.png" }), "Read shot.png"],
  [
    "an MCP tool keeps its server",
    step("mcp__linear__list_issues", { team: "x" }),
    "Ran list_issues · linear",
  ],
  [
    "Nyte's own delegate through MCP is a delegate",
    step("mcp__nyte__delegate", { task: "Check the build", title: "Build check" }),
    "Delegated Build check",
  ],
  [
    "Nyte's own browser tool through MCP has its words",
    step("mcp__nyte__browser_click", { ref: "e1" }),
    "Clicked",
  ],
  [
    "the browser tool reads by its action",
    step("mcp__nyte__browser", { action: "click", ref: "e1" }),
    "Clicked",
  ],
  [
    "a browser call too long to show its input reads by its label",
    step("browser", undefined, { label: "browser evaluate" }),
    "Executed JS",
  ],
])("%s", (_name, called, expected) => {
  expect(line(called)).toBe(expected);
});

test("a running and a verbless harness call read in their tense", () => {
  expect(line(step("Grep", { pattern: "foo", path: "/repo" }), "running")).toBe(
    "Searching foo in repo",
  );
  expect(line(step("Glob", { pattern: "*.md" }), "running")).toBe("Finding files *.md");
  expect(line(step("Grep", { pattern: "foo" }), "none")).toBe("foo search");
  expect(line(step("TodoWrite", { todos: [] }), "running")).toBe("Updating plan");
  expect(line(step("Skill", { skill: "unslop" }), "running")).toBe("Using skill unslop");
});

test("a harness call reads as Nyte's tool, and keeps its own keys for cards", () => {
  expect(toolClass(step("mcp__nyte__delegate", { task: "Go", background: true }))).toEqual({
    kind: "delegate",
    role: "create",
    title: "Go",
    child: null,
  });
  expect(toolClass(step("Glob", { pattern: "*.ts", path: "src" }))).toEqual({
    kind: "search",
    query: "*.ts",
    path: "src",
    files: true,
  });
  expect(canonicalTool("Read", { file_path: "a.ts", offset: 4 })).toEqual({
    name: "read",
    input: { file_path: "a.ts", offset: 4 },
  });
  expect(canonicalTool("delegate", { task: "x" })).toEqual({
    name: "delegate",
    input: { task: "x" },
  });
});

test("a server's search tool reads as a search when it names its pattern", () => {
  expect(toolClass(step("find_text", { pattern: "foo" }, { tool: { kind: "search" } }))).toEqual({
    kind: "search",
    query: "foo",
    files: false,
  });
  expect(
    toolClass(step("find_text", {}, { tool: { kind: "search", title: "Find text" } })),
  ).toEqual({ kind: "custom", label: "Find text" });
});

test("a harness call whose input was left out reads its edits or its label", () => {
  expect(
    toolClass(
      step("Write", undefined, {
        label: 'Write {"content":"…","file_path":"/repo/x.ts"',
        edits: [{ path: "/repo/x.ts", status: "added", added: 1, removed: 0 }],
      }),
    ),
  ).toEqual({ kind: "edit", path: "/repo/x.ts" });
  expect(toolClass(step("Edit", undefined, { label: 'Edit {"old_string":"cut sho' }))).toEqual({
    kind: "custom",
    label: "edit",
  });
  expect(toolClass(step("Bash", undefined, { label: "$ pnpm test" }))).toEqual({
    kind: "shell",
    command: "pnpm test",
  });
  expect(toolClass(step("Task", undefined, { label: "Task: Review the diff\nmore" }))).toEqual({
    kind: "delegate",
    role: "task",
    title: "Review the diff",
    child: null,
  });
});

test("a harness call's message carries Nyte's name and keys, so its card and group find it", () => {
  const messages = stepMessages({
    steps: [
      step("mcp__nyte__browser_open", { url: "https://a.dev" }, { outcome: "ok", result: "e2" }),
      step("browser_click", { ref: "e1" }, { tool: { kind: "browse" }, outcome: "ok" }),
      step("browser", { action: "type", ref: "e1", text: "hi" }, { outcome: "ok" }),
      step("WebSearch", { query: "nyte" }, { outcome: "ok" }),
    ],
    live: [{ id: "live-1", kind: "tool", text: "", name: "Read", input: { file_path: "a.ts" } }],
    answer: undefined,
    run: "running",
  });
  const tools = messages.filter(showsTool);

  expect(tools.map((message) => message.state.name)).toEqual([
    "browser_open",
    "browser_click",
    "browser_type",
    "web_search",
    "read",
  ]);
  expect(tools[2]?.state.args).toEqual({ ref: "e1", text: "hi" });
  expect(tools[4]?.state.args).toEqual({ file_path: "a.ts" });
  expect(stepEntries(tools, true).map((entry) => entry.kind)).toEqual(["browser", "tool", "tool"]);
});

test("a nested harness call reads as Nyte's tool", () => {
  const [script] = stepMessages({
    steps: [
      step(
        "codemode",
        { code: "x" },
        {
          tool: { kind: "script" },
          outcome: "ok",
          calls: [
            {
              id: "call:1",
              name: "Grep",
              label: "Grep foo",
              input: { pattern: "foo" },
              outcome: "ok",
              created_at: "2026-12-11T16:58:01.000Z",
            },
          ],
        },
      ),
    ],
    live: [],
    answer: undefined,
    run: "completed",
  });

  expect(script?.partKind === "tool" && script.calls?.[0]?.state).toMatchObject({
    name: "search",
    class: { kind: "search", query: "foo", files: false },
  });
});

test("a subagent's latest harness call reads as its activity", () => {
  expect(
    agentActivity(
      { kind: "tool", name: "Grep", input: { pattern: "foo", path: "/repo/src" } },
      CWD,
      [],
    ),
  ).toBe("Searching foo in src");
  expect(
    agentActivity({ kind: "tool", name: "Bash", input: { command: zsh("ls") } }, CWD, []),
  ).toBe("Running ls");
  expect(agentActivity({ kind: "tool", name: "Skill", input: { skill: "unslop" } }, CWD, [])).toBe(
    "Using skill unslop",
  );
});

test("a plan's steps read from Codex's plan or Claude Code's todos", () => {
  expect(
    planSteps({
      plan: [
        { step: "Read the code", status: "completed" },
        { step: "Fix it", status: "inProgress" },
        { step: "Test it", status: "pending" },
        { step: "", status: "pending" },
        { step: "Odd", status: "skipped" },
      ],
    }),
  ).toEqual([
    { text: "Read the code", status: "done" },
    { text: "Fix it", status: "active" },
    { text: "Test it", status: "pending" },
  ]);
  expect(
    planSteps({
      todos: [
        { content: "Read", status: "completed", activeForm: "Reading" },
        { content: "Fix", status: "in_progress", activeForm: "Fixing" },
      ],
    }),
  ).toEqual([
    { text: "Read", status: "done" },
    { text: "Fix", status: "active" },
  ]);
  expect(planSteps(null)).toEqual([]);
});

test.each<[string, string]>([
  ["/bin/zsh -lc 'pnpm test'", "pnpm test"],
  ["bash -c 'ls -la'", "ls -la"],
  [String.raw`sh -c "echo \"hi\" \$HOME"`, 'echo "hi" $HOME'],
  [String.raw`dash -c 'echo '\''quoted'\'''`, "echo 'quoted'"],
  ["/bin/zsh -lc 'cd /repo && pnpm test'", "pnpm test"],
  ["/bin/zsh -lc 'rg -n foo\n  src'", "rg -n foo src"],
  ["/bin/zsh -lc 'a' && echo b", "/bin/zsh -lc 'a' && echo b"],
  ["bash script.sh", "bash script.sh"],
  ["bash -x -c 'ls'", "bash -x -c 'ls'"],
])("condensedCommand(%j) is %j", (command, expected) => {
  expect(condensedCommand(command, CWD)).toBe(expected);
});

test("a group counts its searches with what it explored", () => {
  const messages = stepMessages({
    steps: [
      step("Read", { file_path: "/repo/a.ts" }, { outcome: "ok" }),
      step("Read", { file_path: "/repo/b.ts" }, { outcome: "ok" }),
      step("Grep", { pattern: "foo" }, { outcome: "ok" }),
      step("Glob", { pattern: "*.ts" }, { outcome: "ok" }),
      step("Grep", { pattern: "bar" }, { outcome: "ok" }),
    ],
    live: [],
    answer: undefined,
    run: "completed",
  }).filter(showsTool);

  expect(stepGroupLine({ messages, durationMs: 0, running: false })).toEqual({
    verb: "Explored",
    detail: "2 files, 3 searches",
  });
  expect(stepGroupLine({ messages: messages.slice(2, 3), durationMs: 0, running: false })).toEqual({
    verb: "Explored",
    detail: "1 search",
  });
  expect(stepGroupLine({ messages, durationMs: 0, running: true })).toEqual({
    verb: "Exploring",
    detail: "2 files, 3 searches",
  });

  const edited = stepMessages({
    steps: [
      step("Edit", { file_path: "/repo/a.ts" }, { outcome: "ok" }),
      step("Grep", { pattern: "foo" }, { outcome: "ok" }),
      step("Bash", { command: "false" }, { outcome: "error" }),
    ],
    live: [],
    answer: undefined,
    run: "completed",
  }).filter(showsTool);

  expect(stepGroupLine({ messages: edited, durationMs: 0, running: false }).verb).toBe(
    "1 file edited, 1 search succeeded, 1 failed",
  );
  expect(stepGroupLine({ messages: edited.slice(0, 2), durationMs: 0, running: false })).toEqual({
    verb: "Edited",
    detail: "a.ts, explored 1 search",
  });
});

test("a patch that changed several files counts each of them", () => {
  const edits = ["/repo/a.ts", "/repo/b.ts", "/repo/c.ts"].map((path) => ({
    path,
    status: "modified" as const,
    added: 1,
    removed: 1,
  }));
  const messages = stepMessages({
    steps: [
      step(
        "apply_patch",
        { changes: edits.map(({ path }) => ({ path, kind: { type: "update" } })) },
        { outcome: "ok", result: "entry_2", edits },
      ),
    ],
    live: [],
    answer: undefined,
    run: "completed",
  }).filter(showsTool);

  expect(stepGroupLine({ messages, durationMs: 0, running: false })).toEqual({
    verb: "Edited",
    detail: "3 files",
  });
});
