// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { ChatsEntry, ChatsStep } from "@nyte-ai/sdk/server";
import { showsTool, stepMessages } from "@nyte-ai/sdk/view";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { TranscriptScopeContext } from "../transcript-context.ts";
import { ToolCallView } from "./tool-call.tsx";
import { searchResults } from "./web-call.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

function mount(
  extra: Partial<ChatsStep>,
  readEntry: (entry: string) => Promise<ChatsEntry> = () => new Promise(() => {}),
): HTMLElement {
  const [message] = stepMessages({
    steps: [
      {
        key: "call:c1",
        entry: "entry_1",
        created_at: "2026-12-11T16:58:01.000Z",
        kind: "tool",
        ...extra,
      },
    ],
    live: [],
    answer: undefined,
    run: "completed",
  });

  if (message === undefined || !showsTool(message)) throw new Error("The step isn't a tool.");
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.body.appendChild(document.createElement("div"));

  act(() =>
    createRoot(host).render(
      <TranscriptScopeContext value={{ chatId: "chat_1", readEntry }}>
        <ToolCallView message={message} cwd="/repo" />
      </TranscriptScopeContext>,
    ),
  );

  return host;
}

function line(host: HTMLElement): string {
  return words(host.querySelector("button"));
}

function words(element: Element | null): string {
  const walker = document.createTreeWalker(element ?? document.body, NodeFilter.SHOW_TEXT);
  const found: string[] = [];

  while (walker.nextNode() !== null) found.push(walker.currentNode.textContent ?? "");

  return found.join(" ").replaceAll(/\s+/gu, " ").trim();
}

const CODEX_PLAN: Partial<ChatsStep> = {
  name: "update_plan",
  outcome: "ok",
  result: "entry_2",
  input: {
    explanation: "Start with the parser.",
    plan: [
      { step: "Read the parser", status: "completed" },
      { step: "Write a failing test", status: "completed" },
      { step: "Fix the parser", status: "inProgress" },
      { step: "Run the suite", status: "pending" },
    ],
  },
};

test("a plan is one line saying how far it is, which opens to its steps", () => {
  const host = mount(CODEX_PLAN);
  const trigger = host.querySelector("button");

  expect(line(host)).toBe("Updated plan 2 of 4 done");
  expect(host.querySelector("[data-tool-body]")?.hasAttribute("hidden")).toBe(true);

  act(() => trigger?.click());

  expect(host.querySelector("[data-tool-body]")?.hasAttribute("hidden")).toBe(false);

  const steps = [...host.querySelectorAll("li")];

  expect(steps.map((item) => words(item))).toEqual([
    "Read the parser",
    "Write a failing test",
    "Fix the parser",
    "Run the suite",
  ]);
  expect(
    steps.map((item) => item.querySelector('[role="img"]')?.getAttribute("aria-label")),
  ).toEqual(["Done", "Done", "In progress", "Pending"]);
  expect(steps[0]?.className).not.toBe(steps[2]?.className);
  expect(steps[2]?.className).not.toBe(steps[3]?.className);
});

test("Claude Code's TodoWrite is the same plan line", () => {
  const host = mount({
    name: "TodoWrite",
    outcome: "ok",
    input: {
      todos: [
        { content: "Map the tools", status: "completed", activeForm: "Mapping the tools" },
        { content: "Draw the card", status: "in_progress", activeForm: "Drawing the card" },
        { content: "Test it", status: "pending", activeForm: "Testing it" },
      ],
    },
  });

  expect(line(host)).toBe("Updated plan 1 of 3 done");
  act(() => host.querySelector("button")?.click());
  expect(words(host.querySelector("ol"))).toBe("Map the tools Draw the card Test it");
});

test("a plan too long for its step reads its steps from its entry", async () => {
  const entry: ChatsEntry = {
    id: "entry_1",
    number: 1,
    run: "run_1",
    created_at: "2026-12-11T16:58:01.000Z",
    message: {
      role: "assistant",
      parts: [
        {
          type: "tool_call",
          id: "c1",
          name: "TodoWrite",
          input: { todos: [{ content: "Only step", status: "completed", activeForm: "x" }] },
        },
      ],
    },
  };
  const host = mount({ name: "TodoWrite", outcome: "ok" }, () => Promise.resolve(entry));

  await act(async () => {
    await Promise.resolve();
  });

  expect(line(host)).toBe("Updated plan 1 of 1 done");
});

test("a plan that stopped reads without a verb", () => {
  expect(line(mount({ ...CODEX_PLAN, outcome: "stopped" }))).toBe("Plan 2 of 4 done · Stopped");
});

const CLAUDE_SEARCH = [
  'Web search results for query: "electron 45"',
  "",
  'Links: [{"title":"Electron releases","url":"https://www.electronjs.org/releases"},{"title":"https://github.com/electron/electron","url":"https://github.com/electron/electron"},{"url":"https://nodejs.org/en"},{"title":"React","url":"https://react.dev/blog"},{"title":"MDN","url":"https://developer.mozilla.org/"}]',
  "",
  "Electron 45 shipped in December.",
  "",
  'Links: [{"title":"Electron releases","url":"https://www.electronjs.org/releases"}]',
].join("\n");

test("Claude Code's web search results are read from its Links lines, once each", () => {
  expect(searchResults(CLAUDE_SEARCH)).toEqual([
    { url: "https://www.electronjs.org/releases", title: "Electron releases" },
    { url: "https://github.com/electron/electron", title: undefined },
    { url: "https://nodejs.org/en", title: undefined },
    { url: "https://react.dev/blog", title: "React" },
    { url: "https://developer.mozilla.org/", title: "MDN" },
  ]);
  expect(searchResults('Links: [{"title":"cut short","url":"https://a.dev"')).toEqual([]);
  expect(searchResults('Links: [{"title":"No URL"}, 4, null]')).toEqual([]);
});

test("Claude Code's WebSearch is the web search card, with its sources as chips", () => {
  const host = mount({
    name: "WebSearch",
    input: { query: "electron 45" },
    outcome: "ok",
    text: CLAUDE_SEARCH,
  });

  expect(words(host)).toBe(
    "Searched web electron 45 electronjs.org github.com nodejs.org react.dev + 1 more",
  );
  expect(
    host.querySelector('a[href="https://www.electronjs.org/releases"]')?.getAttribute("title"),
  ).toBe("Electron releases");
});

test("Claude Code's WebFetch is the fetch line", () => {
  const host = mount({
    name: "WebFetch",
    input: { url: "https://www.example.com/docs/start", prompt: "Summarize" },
    outcome: "ok",
  });

  expect(words(host)).toBe("Read example.com /docs/start");
});

test("a harness's search reads its pattern and where it looked", () => {
  expect(
    words(
      mount({ name: "Grep", input: { pattern: "useState", path: "/repo/src" }, outcome: "ok" }),
    ),
  ).toBe("Searched useState in src");
  expect(words(mount({ name: "Glob", input: { pattern: "**/*.ts" }, outcome: "ok" }))).toBe(
    "Found files **/*.ts",
  );
});

test("a Codex command reads without its shell wrapper, and its read as a read", () => {
  expect(
    line(mount({ name: "shell", input: { command: "/bin/zsh -lc 'pnpm test'" }, outcome: "ok" })),
  ).toBe("Ran pnpm test");
  expect(
    words(
      mount({
        name: "shell",
        input: {
          command: "/bin/zsh -lc 'sed -n 1,40p src/app.ts'",
          actions: [
            {
              type: "read",
              command: "sed -n 1,40p src/app.ts",
              name: "app.ts",
              path: "src/app.ts",
            },
          ],
        },
        outcome: "ok",
      }),
    ),
  ).toBe("Read app.ts");
});

test("Claude Code's Edit is the edit line, with the diff stats of the edit its result carries", () => {
  const host = mount({
    name: "Edit",
    input: { file_path: "/repo/src/app.ts", old_string: "a", new_string: "b" },
    outcome: "ok",
    edits: [{ path: "/repo/src/app.ts", status: "modified", added: 2, removed: 1 }],
  });

  expect(words(host)).toMatch(/^Edited app\.ts \+/u);
  expect(host.querySelector('[aria-label="2 added, 1 removed"]')).not.toBeNull();
});

test("a Codex patch that changed several files is one edit line per file", () => {
  const host = mount({
    name: "apply_patch",
    input: {
      changes: [
        { path: "/repo/src/a.ts", kind: { type: "update" }, diff: "" },
        { path: "/repo/src/b.ts", kind: { type: "add" }, diff: "" },
      ],
    },
    outcome: "ok",
    edits: [
      { path: "/repo/src/a.ts", status: "modified", added: 2, removed: 1 },
      { path: "/repo/src/b.ts", status: "added", added: 5, removed: 0 },
    ],
  });

  expect(words(host)).toMatch(/^Edited a\.ts .*Created b\.ts/u);
  expect(host.querySelector('[aria-label="2 added, 1 removed"]')).not.toBeNull();
  expect(host.querySelector('[aria-label="5 added, 0 removed"]')).not.toBeNull();
});
