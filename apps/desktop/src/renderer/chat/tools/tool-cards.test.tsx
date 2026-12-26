// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { ChatsEntry, ChatsRunView, ChatsStep, ChatsTurn } from "@nyte-ai/sdk/server";
import { stepEntries, turnParts } from "@nyte-ai/sdk/view";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, test, vi } from "vitest";
import { TranscriptScopeProvider } from "../transcript-context.ts";
import { ChatTranscript } from "../transcript.tsx";
import { StepEntryView } from "../steps/group.tsx";
import { ToolCallView } from "./tool-call.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const mounted: Root[] = [];

afterEach(() => {
  for (const root of mounted.splice(0)) act(() => root.unmount());
  document.body.replaceChildren();
});

function rendered(host: HTMLElement): Root {
  const root = createRoot(host);

  mounted.push(root);

  return root;
}

function step(extra: Partial<ChatsStep>): ChatsStep {
  return {
    key: "call:c1",
    entry: "entry_1",
    created_at: "2026-12-11T16:58:01.000Z",
    kind: "tool",
    ...extra,
  };
}

function mount(
  extra: Partial<ChatsStep>,
  readEntry: (entry: string) => Promise<ChatsEntry> = () => new Promise(() => {}),
): HTMLElement {
  const [message] = turnParts({
    steps: [step(extra)],
    live: [],
    answer: undefined,
    run: "completed",
  });

  if (message?.kind !== "tool") throw new Error("The step isn't a tool.");
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.body.appendChild(document.createElement("div"));

  act(() =>
    rendered(host).render(
      <TranscriptScopeProvider value={{ chatId: "chat_1", readEntry }}>
        <ToolCallView call={message} cwd="/repo" />
      </TranscriptScopeProvider>,
    ),
  );

  return host;
}

function words(element: Element | null): string {
  const walker = document.createTreeWalker(element ?? document.body, NodeFilter.SHOW_TEXT);
  const found: string[] = [];

  while (walker.nextNode() !== null) found.push(walker.currentNode.textContent ?? "");

  return found.join(" ").replaceAll(/\s+/gu, " ").trim();
}

const LINEAR: Partial<ChatsStep> = {
  name: "mcp__linear__list_issues",
  tool: { kind: "other", title: "List issues", extension: "mcp__linear" },
  result: "entry_2",
  outcome: "ok",
  ended_at: "2026-12-11T16:58:02.200Z",
};

test("a command and a subagent's report list the files they changed under their line", () => {
  const edits = [
    { path: "/repo/src/parse.py", status: "modified", added: 12, removed: 4 },
    { path: "/repo/src/new.py", status: "added", added: 3, removed: 0 },
  ] as const;

  for (const call of [
    { name: "shell", input: { command: "python3 fix.py" }, outcome: "error" },
    { name: "await", input: { title: "Parser" }, outcome: "ok" },
  ] as const) {
    const shown = words(mount({ ...call, edits: [...edits], result: "entry_2" }));

    expect(shown).toMatch(/Edited parse\.py.*12.*4.*Created new\.py.*3/u);
  }
});

test("an MCP call is a card that reads ran, its title, in its server, over its input and output", () => {
  const card = mount({
    ...LINEAR,
    input: { team: "ENG", open: true },
    text: "ENG-412 Pinned chats vanish after paging",
  }).querySelector('[role="group"]');

  expect(card?.getAttribute("aria-label")).toBe("List issues in Linear");
  expect(words(card?.querySelector("button") ?? null)).toBe("Ran List issues in Linear");
  expect(words(card?.querySelector("dl") ?? null)).toBe('team "ENG" open true');
  expect(words(card?.querySelector("[data-tool-body]") ?? null)).toBe(
    'Input team "ENG" open true Output ENG-412 Pinned chats vanish after paging 1.2s',
  );
});

test("an MCP card reads an input too long for its step, and its clipped output, once it opens", async () => {
  const whole = new Map<string, ChatsEntry>([
    [
      "entry_1",
      {
        id: "entry_1",
        number: 1,
        run: "run_1",
        created_at: "2026-12-11T16:58:01.000Z",
        message: {
          role: "assistant",
          parts: [
            { type: "tool_call", id: "c1", name: "mcp__linear__list_issues", input: { q: "x" } },
          ],
        },
      },
    ],
    [
      "entry_2",
      {
        id: "entry_2",
        number: 2,
        run: "run_1",
        created_at: "2026-12-11T16:58:02.000Z",
        message: { role: "tool", parts: [{ type: "text", text: "every issue" }] },
      },
    ],
  ]);
  const readEntry = vi.fn((entry: string) => {
    const held = whole.get(entry);

    return held === undefined ? Promise.reject(new Error("No such entry.")) : Promise.resolve(held);
  });
  const card = mount({ ...LINEAR, text: "every", clipped: 11 }, readEntry);

  expect(readEntry).not.toHaveBeenCalled();
  await act(async () => {
    card.querySelector("button")?.click();
    await Promise.resolve();
  });

  expect(words(card.querySelector("[data-tool-body]"))).toBe('Input q "x" Output every issue 1.2s');
});

const SECRET: Partial<ChatsStep> = {
  name: "request_secret",
  tool: { kind: "ask", title: "Ask for a secret", extension: "secrets" },
  input: { name: "GITHUB_TOKEN", label: "GitHub token", reason: "To open the pull request." },
  result: "entry_2",
};

test("a declined secret reads asked for and dismissed, with no failure; a saved one names its file", () => {
  expect(
    words(
      mount({ ...SECRET, outcome: "error", text: "The owner declined to share GitHub token." }),
    ),
  ).toBe("Asked for GitHub token · Dismissed");
  expect(
    words(
      mount({
        ...SECRET,
        outcome: "ok",
        text: "The owner gave GitHub token. It is in /home/secrets/GITHUB_TOKEN.",
      }),
    ),
  ).toBe("Got GitHub token GITHUB_TOKEN");
  expect(words(mount({ ...SECRET, outcome: "error", text: "The owner gave no value." }))).toBe(
    "Asked for GitHub token · Failed",
  );
});

const QUESTIONS: Partial<ChatsStep> = {
  key: "call:q1",
  name: "question",
  tool: { kind: "ask", title: "Ask", extension: "question" },
  input: {
    questions: [
      { header: "Finish", question: "Which sidebar finish?", options: [] },
      { header: "Ship", question: "Ship it this release?", options: [] },
    ],
  },
};

function transcript(question: Partial<ChatsStep>, status: ChatsRunView["status"]): string {
  const read = step({
    name: "read",
    tool: { kind: "read", title: "Read" },
    input: { path: "src/settings.ts" },
    result: "entry_r",
    outcome: "ok",
  });
  const turn: ChatsTurn = {
    id: "turn_1",
    run: "run_1",
    created_at: "2026-12-11T16:58:00.000Z",
    sequence: "1",
    text: "Rename the setting and ask me which default to ship.",
    work: { steps: 2, calls: 2 },
    steps: [read, step(question)],
  };

  return renderToStaticMarkup(
    <ChatTranscript
      turns={[turn]}
      runs={[{ id: "run_1", status, created_at: "2026-12-11T16:58:00.000Z" }]}
      work={new Map([[turn.id, { status: "ready", data: { steps: turn.steps } }]])}
    />,
  );
}

test("an answered question is a record of each question and answer, outside the steps before it", () => {
  const html = transcript(
    {
      ...QUESTIONS,
      result: "entry_2",
      outcome: "ok",
      text: "Which sidebar finish?: Glass vibrancy\nShip it this release?: Unanswered",
    },
    "completed",
  );
  const page = document.createElement("div");
  page.innerHTML = html;

  expect(words(page.querySelector('[role="group"][aria-label="Questions"]'))).toBe(
    "Which sidebar finish? Glass vibrancy Ship it this release? Unanswered",
  );
  expect(html).not.toContain("1 tool");
});

test("a question still waiting is one line that needs input, and a dismissed one reads skipped", () => {
  const waiting = document.createElement("div");
  waiting.innerHTML = transcript(QUESTIONS, "running");

  expect(waiting.querySelector('[aria-label="Questions"]')).toBeNull();
  expect(words(waiting)).toContain("Asked Finish, Ship · Needs input");

  const skipped = document.createElement("div");
  skipped.innerHTML = transcript(
    {
      ...QUESTIONS,
      result: "entry_2",
      outcome: "ok",
      text: "The user did not answer. Continue with your best judgment and say what you assumed.",
    },
    "completed",
  );

  expect(words(skipped.querySelector('[aria-label="Questions"]'))).toBe(
    "Which sidebar finish? Skipped Ship it this release? Skipped",
  );
});

type Called = (action: string, input: ChatsStep["input"]) => Pick<ChatsStep, "name" | "input">;

const ONE_TOOL: Called = (action, input) => ({ name: "browser", input: { action, ...input } });

function browsed(
  calls: readonly (readonly [action: string, input: ChatsStep["input"]])[],
  called: Called,
) {
  const messages = turnParts({
    steps: calls.map(([action, input], index) =>
      step({
        key: `call:b${String(index)}`,
        ...called(action, input),
        tool: { kind: "browse", extension: "browser" },
        result: "entry_2",
        outcome: "ok",
      }),
    ),
    live: [],
    answer: undefined,
    run: "completed",
  }).filter((part) => part.kind === "tool");
  const [entry, ...rest] = stepEntries(messages, true);

  if (entry === undefined || rest.length > 0) throw new Error("The calls aren't one entry.");
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.body.appendChild(document.createElement("div"));

  act(() =>
    rendered(host).render(
      <StepEntryView entry={entry} cwd="/repo" thinkingOnly={false} titled={false} live={false} />,
    ),
  );

  return host;
}

test("calls of the browser tool in a row are one card: the page, how many steps, and each step with what it acted on", () => {
  const card = browsed(
    [
      ["open", { url: "http://localhost:5173/chat" }],
      ["click", { ref: "e14" }],
      ["type", { ref: "e22", text: "hello", submit: true }],
      ["capture", {}],
    ],
    ONE_TOOL,
  ).querySelector('[role="group"][aria-label="Browser"]');

  expect(words(card?.querySelector("button") ?? null)).toBe("Browsed localhost:5173/chat 4 steps");
  expect(words(card?.querySelector("[data-tool-body]") ?? null)).toBe(
    "Opened localhost:5173/chat Clicked e14 Typed and submitted “hello” e22 Took screenshot",
  );
});

test("one browser call alone is a line, not a card", () => {
  const row = browsed([["scroll", { direction: "down" }]], ONE_TOOL);

  expect(row.querySelector('[role="group"]')).toBeNull();
  expect(words(row)).toBe("Scrolled down");
});

test("tool lines read by what the tool did: a list of the chat's folder, a started chat, a titled tool", () => {
  const done: Partial<ChatsStep> = { result: "entry_2", outcome: "ok" };

  expect(words(mount({ ...done, name: "list", tool: { kind: "list", title: "List" } }))).toBe(
    "Listed repo",
  );
  expect(
    words(mount({ ...done, name: "thread_start", tool: { kind: "other", title: "Start chat" } })),
  ).toBe("Started chat");
  expect(
    words(
      mount({
        ...done,
        name: "deploy_preview",
        tool: { kind: "other", title: "Deploy preview", extension: "ship" },
      }),
    ),
  ).toBe("Deploy preview");
});

function line(host: HTMLElement): string {
  return words(host.querySelector("button"));
}

const PLAN: Partial<ChatsStep> = {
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
  const host = mount(PLAN);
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
          name: "update_plan",
          input: { plan: [{ step: "Only step", status: "completed" }] },
        },
      ],
    },
  };
  const host = mount({ name: "update_plan", outcome: "ok" }, () => Promise.resolve(entry));

  await act(async () => {
    await Promise.resolve();
  });

  expect(line(host)).toBe("Updated plan 1 of 1 done");
});

test("a plan that stopped reads without a verb", () => {
  expect(line(mount({ ...PLAN, outcome: "stopped" }))).toBe("Plan 2 of 4 done · Stopped");
});

test("an edit that changed several files is one edit line per file", () => {
  const host = mount({
    name: "edit",
    tool: { kind: "edit", title: "Edit" },
    input: { path: "/repo/src/a.ts" },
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

test("output that couldn't be read whole says so, and Try Again reads it", async () => {
  const read = vi
    .fn<(entry: string) => Promise<ChatsEntry>>()
    .mockRejectedValueOnce(new Error("away"))
    .mockResolvedValue({
      id: "entry_2",
      number: 2,
      run: "run_1",
      created_at: "2026-12-11T16:58:02.000Z",
      message: { role: "tool", parts: [{ type: "text", text: "the whole output" }] },
    });
  const host = mount({ ...LINEAR, input: {}, text: "the whole", clipped: 16 }, read);
  await act(async () => host.querySelector("button")?.click());

  expect(words(host)).toContain("Couldn't load the rest.");
  const again = [...host.querySelectorAll("button")].find(
    (button) => button.textContent === "Try Again",
  );
  await act(async () => again?.click());

  expect(words(host)).toContain("the whole output");
  expect(words(host)).not.toContain("Couldn't load the rest.");
});

test("a call that wrote more files than the server lists counts the rest, and a deleted one has no link", () => {
  const host = mount({
    name: "edit",
    tool: { kind: "edit" },
    input: { path: "/repo/a.ts" },
    outcome: "ok",
    result: "entry_2",
    edits: [
      { path: "/repo/a.ts", status: "modified", added: 1, removed: 1 },
      { path: "/repo/b.ts", status: "deleted", added: 0, removed: 9 },
    ],
    more_edits: 10,
  });

  expect(words(host)).toMatch(/Edited a\.ts.*Deleted b\.ts.*\+10 more files/u);
  expect([...host.querySelectorAll("a")].map((link) => link.textContent)).not.toContain("b.ts");
});

test("a diff that failed to load is read again when the edit opens again", async () => {
  const [call] = turnParts({
    steps: [
      step({
        name: "edit",
        tool: { kind: "edit" },
        input: { path: "/repo/a.ts" },
        outcome: "ok",
        result: "entry_2",
        edits: [
          { path: "/repo/a.ts", status: "modified", added: 1, removed: 1, old: "old", new: "new" },
        ],
      }),
    ],
    live: [],
    answer: undefined,
    run: "completed",
  });
  if (call?.kind !== "tool") throw new Error("The step isn't a tool.");
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const readBlob = vi.fn(() => Promise.reject(new Error("away")));
  const host = document.body.appendChild(document.createElement("div"));
  act(() =>
    rendered(host).render(
      <TranscriptScopeProvider
        value={{ chatId: "chat_1", readEntry: () => new Promise(() => {}), readBlob }}
      >
        <ToolCallView call={call} cwd="/repo" />
      </TranscriptScopeProvider>,
    ),
  );
  const toggle = async (): Promise<void> =>
    act(async () => host.querySelector<HTMLElement>("[aria-expanded]")?.click());

  await toggle();
  expect(words(host)).toContain("Couldn't load the diff");
  const once = readBlob.mock.calls.length;
  await toggle();
  await toggle();
  expect(readBlob.mock.calls.length).toBeGreaterThan(once);
});

test("a command's long flags look like its short ones", () => {
  const host = mount({
    name: "shell",
    tool: { kind: "shell" },
    input: { command: "pnpm --dir apps/x test -r" },
    outcome: "ok",
    result: "entry_2",
  });
  act(() => host.querySelector<HTMLElement>("[aria-expanded]")?.click());
  const look = (text: string): string | undefined =>
    [...host.querySelectorAll("code span")].find((token) => token.textContent === text)?.className;

  expect(look("--dir")).toBeDefined();
  expect(look("--dir")).toBe(look("-r"));
  expect(look("--dir")).not.toBe(look("test"));
});
