// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { ChatsChange, ChatsRow, ModelsView } from "@nyte-ai/sdk/server";
import { ServerError } from "@nyte-ai/sdk/server";
import { MotionGlobalConfig } from "motion/react";
import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  CHAT,
  FOLDER,
  composerField,
  fakeConnection,
  mainComposer,
  mounted,
  pick,
  render,
  rerender,
  settle,
  shot,
  snapshot,
  stubUpload,
  submit,
  turnFor,
  typeInComposer,
} from "./chat-screen-kit.tsx";
import type { Fake } from "./chat-screen-kit.tsx";
import { composerDrafts } from "../composer/drafts.ts";
import { resetTerminalStore } from "../terminal/terminal-store.ts";
import { workbench } from "../workbench/store.ts";
import "../shell/workbench-tabs.ts";
import type { ChatScreenProps } from "./chat-screen.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  MotionGlobalConfig.skipAnimations = true;
  MotionGlobalConfig.useManualTiming = true;
});

afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
  composerDrafts.forget(`chat:${CHAT}`);
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

test("a picked file uploads to the chat, shows in the composer, and the send names its path", async () => {
  const upload = stubUpload();
  const fake = fakeConnection({ snapshot: snapshot() });
  const host = await render(fake);
  const form = mainComposer(host);

  await pick(form, new File(["png"], "shot.png", { type: "image/png" }));

  expect(upload.urls[0]).toMatch(
    /^\/api\/attachments\?chat=chat_parent&id=[0-9a-f-]{36}&name=shot.png$/u,
  );
  expect(form.querySelector('img[alt="shot.png"]')?.getAttribute("src")).toBe("blob:shot");

  await submit(form);

  const sent = fake.calls.find((call) => call.method === "chats.send");
  expect(sent?.params).toMatchObject({ chat: CHAT, text: "", files: [{ path: shot.path }] });
  expect(form.querySelector('img[alt="shot.png"]')).toBeNull();
});

test("a send the server refuses brings its files back with the reason", async () => {
  stubUpload();
  const fake = fakeConnection({
    snapshot: snapshot(),
    answer: (method) =>
      method === "chats.send" ? new ServerError("bad_request", "shot.png is gone") : undefined,
  });
  const host = await render(fake);
  const form = mainComposer(host);

  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);

  await pick(form, new File(["png"], "shot.png", { type: "image/png" }));
  await submit(form);

  expect(form.querySelector('img[alt="shot.png"]')?.getAttribute("src")).toBe("blob:shot");
  expect(revoke).not.toHaveBeenCalled();
  expect(form.querySelector('[role="alert"]')?.textContent).toBe("shot.png is gone");
  revoke.mockRestore();
});

test("editing a queued message sends inbox.edit with its kept files and the new ones", async () => {
  stubUpload();
  const kept = { path: "/srv/kept.png", name: "kept.png", mime: "image/png", size: 1 };
  const fake = fakeConnection({
    snapshot: snapshot([{ id: "entry_q1", delivery: "queue", text: "Then test.", files: [kept] }]),
  });
  const host = await render(fake);

  const edit = host.querySelector<HTMLButtonElement>('button[aria-label="Edit Queued Message"]');
  await act(async () => edit?.click());
  await settle();

  const form = mainComposer(host);
  expect(form.textContent).toContain("Editing queued message");
  expect(form.textContent).toContain("Then test.");

  await pick(form, new File(["png"], "shot.png", { type: "image/png" }));
  await submit(form);

  const edited = fake.calls.find((call) => call.method === "inbox.edit");
  expect(edited?.params).toEqual({
    chat: CHAT,
    item: "entry_q1",
    text: "Then test.",
    files: [{ path: kept.path }, { path: shot.path }],
    delivery: "queue",
  });
  expect(fake.calls.some((call) => call.method === "chats.send")).toBe(false);
  expect(mainComposer(host).textContent).not.toContain("Editing queued message");
});

test("an untrusted folder with its own skills asks once, and Trust Folder calls workspace.trust", async () => {
  const fake = fakeConnection({
    snapshot: snapshot(),
    catalog: {
      trusted: false,
      context_files: [],
      skills: [
        { name: "lint", description: "", scope: "project", path: `${FOLDER}/.agents/skills/lint` },
      ],
    },
  });
  await render(fake);

  const dialog = document.body.querySelector('[role="dialog"]');
  expect(dialog?.textContent).toContain("Trust Folder");
  expect(dialog?.textContent).toContain(FOLDER);

  const trust = [...(dialog?.querySelectorAll("button") ?? [])].find(
    (button) => button.textContent === "Trust Folder",
  );
  await act(async () => trust?.click());
  await settle();

  expect(fake.calls.find((call) => call.method === "workspace.trust")?.params).toEqual({
    folder: FOLDER,
    trusted: true,
  });
});

test("a chat without a folder takes no other folder once it is read", async () => {
  const { folder: _folder, ...chat } = snapshot().chat;
  const skill = { name: "lint", description: "", scope: "project", path: "/last/lint" } as const;
  const catalog = { trusted: false, context_files: [], skills: [skill] };

  await render(fakeConnection({ snapshot: { ...snapshot(), chat }, catalog }), {
    fallbackFolder: "/last",
  });

  expect(document.body.querySelector('[role="dialog"]')).toBeNull();
});

test("a delegate step shows its child as an agent row that opens the child next to its parent, and the Agents tray opens it in a tab of its own", async () => {
  const child: ChatsRow = {
    id: "chat_child",
    title: "Audit lint rules",
    parent: CHAT,
    created_at: "2026-12-11T10:00:00Z",
    updated_at: "2026-12-11T10:05:00Z",
    sequence: "2",
    status: "failed",
  };
  const turn: ChatsChange["turns"][number] = {
    id: "entry_turn",
    run: "run_1",
    created_at: "2026-12-11T10:00:00Z",
    sequence: "1",
    text: "Audit the lint rules.",
    work: { steps: 1, calls: 1, failed: 0 },
    steps: [
      {
        key: "call:1",
        entry: "entry_call",
        created_at: "2026-12-11T10:00:01Z",
        kind: "tool",
        name: "task",
        label: "task: Audit lint rules",
        tool: { kind: "delegate", title: "Task" },
        input: { task: "Audit lint rules" },
        child: "chat_child",
        result: "entry_result",
        outcome: "ok",
      },
    ],
  };
  const fake = fakeConnection({
    snapshot: snapshot([], [turn]),
    children: [child],
  });
  const opened: unknown[] = [];
  const host = await render(fake, { onOpenChat: (...args) => opened.push(args) });

  const row = host.querySelector<HTMLElement>('[data-subagent-row="chat_child"]');
  expect(row?.textContent).toContain("Audit lint rules");
  expect(row?.textContent).toContain("Failed");
  expect(
    fake.calls.some((call) => call.method === "chats.list" && call.params["parent"] === CHAT),
  ).toBe(true);

  await act(async () => row?.click());

  expect(opened).toEqual([["chat_child", CHAT, child]]);

  await act(async () => host.querySelector<HTMLElement>('[aria-description^="Agents"]')?.click());
  await settle();
  await act(async () =>
    host.querySelector<HTMLElement>('[aria-label="Open Audit lint rules"]')?.click(),
  );

  expect(opened.at(-1)).toEqual(["chat_child", CHAT, undefined]);
});

test("the Agents tray dots a finished agent that is unread, and marks one that ended on Stop", async () => {
  const agent = (id: string, title: string, extra: Partial<ChatsRow>): ChatsRow => ({
    id,
    title,
    parent: CHAT,
    created_at: "2026-12-11T10:00:00Z",
    updated_at: "2026-12-11T10:05:00Z",
    sequence: "2",
    ...extra,
  });
  const fake = fakeConnection({
    snapshot: snapshot(),
    children: [
      agent("chat_read", "Step groups", {}),
      agent("chat_unread", "Audit lint rules", { unread: true }),
      agent("chat_stopped", "Scroll anchoring", { status: "stopped" }),
    ],
  });
  const host = await render(fake);

  await press(buttonNamed(host, "Agents"));

  const marks = (title: string): readonly (string | null)[] =>
    [...buttonNamed(host, `Open ${title}`).querySelectorAll("[aria-label]")].map((mark) =>
      mark.getAttribute("aria-label"),
    );

  expect(marks("Step groups")).toEqual(["Done"]);
  expect(marks("Audit lint rules")).toEqual(["Unread"]);
  expect(marks("Scroll anchoring")).toEqual(["Stopped"]);
});

test("a chat on show is marked read at each row that lands unread, and not while the window is away", async () => {
  const row = (extra: Partial<ChatsRow>): ChatsRow => ({
    id: CHAT,
    title: "Parent",
    created_at: "2026-12-11T10:00:00Z",
    updated_at: "2026-12-11T10:05:00Z",
    sequence: "2",
    ...extra,
  });
  const focused = vi.spyOn(document, "hasFocus").mockReturnValue(true);
  const onMarkRead = vi.fn();
  const fake = fakeConnection({ snapshot: snapshot() });
  const host = await render(fake, { chats: [row({ unread: true })], onMarkRead });

  expect(onMarkRead).toHaveBeenCalledTimes(1);

  await rerender(host, fake, { chats: [row({})], onMarkRead });
  expect(onMarkRead).toHaveBeenCalledTimes(1);

  await rerender(host, fake, { chats: [row({ unread: true, sequence: "5" })], onMarkRead });
  expect(onMarkRead).toHaveBeenCalledTimes(2);

  await rerender(host, fake, { chats: [row({ sequence: "5" })], onMarkRead });
  expect(onMarkRead).toHaveBeenCalledTimes(2);

  focused.mockReturnValue(false);
  await act(async () => {
    window.dispatchEvent(new Event("blur"));
  });
  await rerender(host, fake, { chats: [row({ unread: true, sequence: "8" })], onMarkRead });
  expect(onMarkRead).toHaveBeenCalledTimes(2);

  focused.mockReturnValue(true);
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });
  expect(onMarkRead).toHaveBeenCalledTimes(3);
  expect(onMarkRead).toHaveBeenLastCalledWith(CHAT, "8");
  focused.mockRestore();
});

const JOB = "terminal_job";

const jobTerminal = {
  id: JOB,
  folder: FOLDER,
  chat: CHAT,
  command: "pnpm dev",
  epoch: 1,
  columns: 200,
  rows: 50,
  pid: 7,
  busy: true,
  started_at: 1,
};

function buttonNamed(host: ParentNode, name: string): HTMLButtonElement {
  const button = [...host.querySelectorAll<HTMLButtonElement>("button")].find(
    (candidate) => candidate.getAttribute("aria-label") === name || candidate.title === name,
  );

  if (button === undefined) throw new Error(`no button ${name}`);

  return button;
}

async function press(button: HTMLButtonElement): Promise<void> {
  await act(async () => {
    button.click();
  });
  await settle();
}

test("a background job shows as a Terminals pill; its tray stops it with activity.act and opens its terminal in the workbench", async () => {
  const fake = fakeConnection({
    snapshot: snapshot(),
    streams: {
      "terminals.watch": { cursor: "1", terminals: [jobTerminal] },
    },
    answer: (method) => (method === "terminals.connect" ? new Error("offline") : undefined),
  });
  vi.stubGlobal("fetch", () => new Promise(() => undefined));
  const host = await render(fake, {
    activityRecords: [
      {
        id: JOB,
        app: "job",
        state: "working",
        title: "pnpm dev",
        chat: CHAT,
        run: "run_1",
        actions: [{ id: "stop", label: "Stop" }],
      },
    ],
  });

  const pill = buttonNamed(host, "Terminals");
  expect(pill.textContent).toContain("1");

  await press(pill);
  await press(buttonNamed(host, "Stop pnpm dev"));
  expect(fake.calls.find((call) => call.method === "activity.act")?.params).toEqual({
    id: JOB,
    action: "stop",
  });

  await press(buttonNamed(host, "Open pnpm dev"));
  const view = workbench.getView(FOLDER);
  expect(view.tabs.find((tab) => tab.id === view.active)).toMatchObject({
    kind: "terminal",
    terminal: JOB,
    owner: "job",
  });
  expect(view.expanded).toBe(true);
  await act(() => vi.dynamicImportSettled());
  expect(host.querySelector('section[aria-label="Terminal"]')).not.toBeNull();
  expect(host.querySelector('[aria-label="Output"]')).toBeNull();
  act(() => resetTerminalStore());
});

test("a finished job is listed until it is cleared, and a stopped one reads as stopped", async () => {
  const fake = fakeConnection({
    snapshot: snapshot(),
    streams: {
      "terminals.watch": {
        cursor: "1",
        terminals: [{ ...jobTerminal, id: `${JOB}_2`, busy: false, exit: { code: -1 } }],
      },
    },
  });
  const host = await render(fake, {
    activityRecords: [
      {
        id: `${JOB}_2`,
        app: "job",
        state: "error",
        title: "pnpm build",
        msg: "Exited when it was stopped.",
        chat: CHAT,
      },
    ],
  });

  await press(buttonNamed(host, "Terminals"));
  expect(host.innerHTML).toContain('aria-label="Stopped"');

  await press(buttonNamed(host, "Clear pnpm build"));
  expect(host.querySelector('button[title="Terminals"]')).toBeNull();
});

test("Try Again goes on with the chat's newest run after it failed, and only with that one", async () => {
  const ran = snapshot([], [turnFor("Fix the build.", "a"), turnFor("Then the tests.", "b")]);
  const fake = fakeConnection({
    snapshot: {
      ...ran,
      runs: ran.runs.map((run) => ({
        ...run,
        status: "failed",
        failure: "overloaded",
        error: "529 try again in 20 seconds",
      })),
    },
  });
  const host = await render(fake);
  const again = [...host.querySelectorAll("button")].filter(
    (button) => button.textContent === "Try Again",
  );

  expect(host.textContent).toContain("529 try again in 20 seconds");
  expect(again).toHaveLength(1);
  if (again[0] !== undefined) await press(again[0]);
  expect(fake.calls.find((call) => call.method === "runs.retry")?.params).toEqual({
    chat: CHAT,
    run: "run_b",
  });
});

const QUESTION = "run_1/question_1";

function question(multiple: boolean): ChatScreenProps["activityRecords"][number] {
  return {
    id: QUESTION,
    app: "agent",
    state: "blocked",
    kind: "question",
    title: "Database",
    chat: CHAT,
    questions: [
      {
        header: "Database",
        question: "Which database?",
        options: [{ label: "Postgres", description: "The one we run." }, { label: "SQLite" }],
        ...(multiple ? { multiple: true } : {}),
      },
    ],
  };
}

async function choose(host: HTMLElement, label: string): Promise<void> {
  const input = [...host.querySelectorAll<HTMLLabelElement>("label")]
    .find((candidate) => candidate.textContent?.startsWith(label))
    ?.querySelector("input");

  if (input === undefined || input === null) throw new Error(`no choice ${label}`);
  await act(async () => input.click());
}

function submitButton(host: HTMLElement): HTMLButtonElement {
  const button = host.querySelector<HTMLButtonElement>('[data-testid="activity-submit"]');

  if (button === null) throw new Error("no Submit on the question card");

  return button;
}

function acted(fake: Fake): unknown[] {
  return fake.calls.filter((call) => call.method === "activity.act").map((call) => call.params);
}

test("while a question is up, the composer is its answer field and a typed answer goes to activity.act", async () => {
  const fake = fakeConnection({ snapshot: snapshot() });
  const host = await render(fake, { activityRecords: [question(false)] });

  expect(composerField(host).dataset["placeholder"]).toBe("Answer in your own words");
  expect(buttonNamed(host, "Send Answer")).toBeDefined();
  expect(host.querySelector('[data-testid="activity-card"] input[type="text"]')).toBeNull();

  await typeInComposer(host, "  Postgres 17 on the old box  ");
  await submit(mainComposer(host));

  expect(acted(fake)).toEqual([{ id: QUESTION, answers: [["Postgres 17 on the old box"]] }]);
  expect(fake.calls.some((call) => call.method === "chats.send")).toBe(false);
});

test("an answer typed in the composer replaces a single choice, and a choice replaces it", async () => {
  const typedLast = fakeConnection({ snapshot: snapshot() });
  const typedHost = await render(typedLast, { activityRecords: [question(false)] });
  await choose(typedHost, "SQLite");
  await typeInComposer(typedHost, "DuckDB");
  await submit(mainComposer(typedHost));

  const chosenLast = fakeConnection({ snapshot: snapshot() });
  const chosenHost = await render(chosenLast, { activityRecords: [question(false)] });
  await typeInComposer(chosenHost, "DuckDB");
  await choose(chosenHost, "SQLite");
  expect(composerField(chosenHost).textContent).toBe("");
  await press(submitButton(chosenHost));

  expect(acted(typedLast)).toEqual([{ id: QUESTION, answers: [["DuckDB"]] }]);
  expect(acted(chosenLast)).toEqual([{ id: QUESTION, answers: [["SQLite"]] }]);
});

test("an answer typed in the composer joins the choices of a multiple-choice question", async () => {
  const fake = fakeConnection({ snapshot: snapshot() });
  const host = await render(fake, { activityRecords: [question(true)] });

  await choose(host, "Postgres");
  await typeInComposer(host, "DuckDB");
  await submit(mainComposer(host));

  expect(acted(fake)).toEqual([{ id: QUESTION, answers: [["Postgres", "DuckDB"]] }]);
});

test("a question leaves a half-written message in the composer until it is sent", async () => {
  const fake = fakeConnection({ snapshot: snapshot() });
  const host = await render(fake);
  await typeInComposer(host, "Then write the");
  await rerender(host, fake, { activityRecords: [question(false)] });

  expect(composerField(host).textContent).toBe("Then write the");
  expect(composerField(host).dataset["placeholder"]).not.toBe("Answer in your own words");
  await typeInComposer(host, "Then write the release notes.");
  await submit(mainComposer(host));

  expect(acted(fake)).toEqual([]);
  expect(fake.calls.find((call) => call.method === "chats.send")?.params).toMatchObject({
    text: "Then write the release notes.",
  });
  expect(composerField(host).dataset["placeholder"]).toBe("Answer in your own words");
});

test("Type Answer sets a half-written message aside, and it is back once the answer is sent", async () => {
  const fake = fakeConnection({ snapshot: snapshot() });
  const host = await render(fake);
  await typeInComposer(host, "Then write the");
  await rerender(host, fake, { activityRecords: [question(false)] });
  const typeAnswer = [...host.querySelectorAll("button")].find(
    (button) => button.textContent === "Type Answer",
  );

  if (typeAnswer === undefined) throw new Error("no Type Answer on the question card");
  await press(typeAnswer);
  expect(composerField(host).textContent).toBe("");
  await typeInComposer(host, "DuckDB");
  await submit(mainComposer(host));

  expect(acted(fake)).toEqual([{ id: QUESTION, answers: [["DuckDB"]] }]);
  expect(composerField(host).textContent).toBe("Then write the");
});

test("the composer keeps the keyboard while an answer is sent, and brings back one that failed", async () => {
  const answered = Promise.withResolvers<object>();
  const fake = fakeConnection({
    snapshot: snapshot(),
    answer: (method) => (method === "activity.act" ? answered.promise : undefined),
  });
  const host = await render(fake, { activityRecords: [question(false)] });
  await typeInComposer(host, "DuckDB");
  act(() => composerField(host).focus());
  await submit(mainComposer(host));

  expect(composerField(host).getAttribute("aria-disabled")).toBe("false");
  expect(document.activeElement).toBe(composerField(host));

  answered.reject(new Error("The question is gone."));
  await settle();
  expect(host.querySelector('[data-testid="activity-error"]')?.textContent).toBe(
    "The question is gone.",
  );
  expect(composerField(host).textContent).toBe("DuckDB");
});

test("Escape in the answer field dismisses the question", async () => {
  const fake = fakeConnection({ snapshot: snapshot() });
  const host = await render(fake, { activityRecords: [question(false)] });

  await act(async () => {
    composerField(host).dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
  });
  await settle();

  expect(acted(fake)).toEqual([{ id: QUESTION, dismiss: true }]);
});

test("answering one of several questions turns Dismiss into Submit Answered, and Escape keeps the answer", async () => {
  const fake = fakeConnection({ snapshot: snapshot() });
  const host = await render(fake, {
    activityRecords: [
      {
        ...question(false),
        questions: [
          { question: "Which database?", options: [{ label: "Postgres" }, { label: "SQLite" }] },
          { question: "Which region?", options: [{ label: "East" }, { label: "West" }] },
        ],
      },
    ],
  });

  const leave = [...host.querySelectorAll("button")].find(
    (button) => button.textContent === "Dismiss",
  );

  if (leave === undefined) throw new Error("no Dismiss on the question card");
  await choose(host, "SQLite");
  expect(leave.textContent).toBe("Submit Answered");

  await act(async () => {
    composerField(host).dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
  });
  await settle();
  expect(acted(fake)).toEqual([]);

  await press(leave);
  expect(acted(fake)).toEqual([{ id: QUESTION, answers: [["SQLite"], [""]] }]);
});

test("a question that only takes its actions leaves the composer as it is and answers from the card", async () => {
  const fake = fakeConnection({ snapshot: snapshot() });
  const host = await render(fake, {
    activityRecords: [
      {
        id: QUESTION,
        app: "agent",
        state: "blocked",
        kind: "question",
        msg: "Go ahead with it?",
        chat: CHAT,
        actions: [
          { id: "yes", label: "Yes" },
          { id: "not_yet", label: "Not yet" },
        ],
      },
    ],
  });

  expect(composerField(host).dataset["placeholder"]).toBe("Add a follow-up");

  await choose(host, "Not yet");
  await press(submitButton(host));

  expect(acted(fake)).toEqual([{ id: QUESTION, action: "not_yet" }]);
});

const agent: ChatsRow = {
  id: "chat_child",
  title: "Audit lint rules",
  parent: CHAT,
  created_at: "2026-12-11T10:00:00Z",
  updated_at: "2026-12-11T10:05:00Z",
  sequence: "2",
  status: "running",
};

function agentLink(card: Element | null): HTMLButtonElement {
  const link = [...(card?.querySelectorAll("button") ?? [])].find(
    (button) => button.textContent === "Open Audit lint rules chat",
  );

  if (link === undefined) throw new Error("no link to the agent");

  return link;
}

test("a subagent's question shows in its parent with who asked, and answering it there answers the subagent", async () => {
  const fake = fakeConnection({ snapshot: snapshot() });
  const opened: unknown[] = [];
  const host = await render(fake, {
    chats: [agent],
    activityRecords: [{ ...question(false), chat: agent.id }],
    onOpenChat: (...args) => opened.push(args),
  });
  const card = host.querySelector('[data-part="ask/question"]');

  expect(card?.textContent).toContain("Which database?");
  expect(card?.textContent).not.toContain("Asked by this chat");

  await press(agentLink(card));
  expect(opened).toEqual([[agent.id, CHAT, agent]]);

  await choose(host, "SQLite");
  await press(submitButton(host));
  expect(acted(fake)).toEqual([{ id: QUESTION, answers: [["SQLite"]] }]);
});

test("a question from a side chat or another chat's subagent stays out of this chat", async () => {
  const fake = fakeConnection({ snapshot: snapshot() });
  const host = await render(fake, {
    chats: [sideRow(SIDE), { ...agent, parent: "chat_other" }],
    activityRecords: [
      { ...question(false), chat: SIDE },
      { ...question(false), id: "run_2/question_1", chat: agent.id },
    ],
  });

  expect(host.querySelector('[data-testid="activity-card"]')).toBeNull();
});

test("a subagent's approval takes focus in its parent, names who asked, and the arrow keys move between its actions", async () => {
  const fake = fakeConnection({ snapshot: snapshot() });
  const host = await render(fake, {
    chats: [agent],
    activityRecords: [
      {
        id: "run_1/approval_1",
        app: "agent",
        state: "blocked",
        kind: "permission",
        title: "Run this command?",
        msg: "pnpm exec oxlint --fix apps/desktop",
        chat: agent.id,
        actions: [
          { id: "allow", label: "Allow Once" },
          { id: "deny", label: "Deny" },
        ],
      },
    ],
  });
  const card = host.querySelector<HTMLElement>('[data-part="ask/approval"]');
  const arrow = async (key: string): Promise<string | undefined> => {
    await act(async () => {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
      );
    });

    return document.activeElement instanceof HTMLElement
      ? document.activeElement.dataset["actionId"]
      : undefined;
  };

  expect(document.activeElement).toBe(card);
  expect(agentLink(card)).toBeDefined();
  expect(await arrow("ArrowRight")).toBe("allow");
  expect(await arrow("ArrowRight")).toBe("deny");
  expect(await arrow("ArrowRight")).toBe("allow");
  expect(await arrow("ArrowLeft")).toBe("deny");

  await act(async () => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
  });
  await settle();
  expect(acted(fake)).toEqual([{ id: "run_1/approval_1", action: "deny" }]);
});

const SIDE = "chat_side";

function sideRow(id: string): ChatsRow {
  return {
    id,
    title: "Why the move?",
    created_at: "2026-12-12T00:00:00Z",
    updated_at: "2026-12-12T00:00:00Z",
    sequence: "2",
    parent: CHAT,
    side: true,
  };
}

const answered = [
  {
    id: "entry_q",
    run: "run_q",
    created_at: "2026-12-12T00:00:00Z",
    sequence: "1",
    text: "Why the move?",
    work: {},
    steps: [],
    answer: { id: "entry_a", created_at: "2026-12-12T00:00:01Z", text: "To split the tests." },
  },
];

test("switching a chat's model makes it the one the next New Chat starts on", async () => {
  const modelsView: ModelsView = {
    connected: true,
    disabled: [],
    default: { model: { provider: "acme", id: "one" } },
    listings: [],
    providers: [
      {
        id: "acme",
        name: "Acme",
        kind: "api",
        configured: true,
        sign_in: [],
        accounts: [],
        models: [
          { id: "one", name: "One" },
          { id: "two", name: "Two" },
        ],
      },
    ],
  };
  const switched = { model: { provider: "acme", id: "two" }, thinking: "off" };

  const fake = fakeConnection({ snapshot: snapshot() });
  const host = await render(fake, { modelsView });
  await act(async () =>
    host.querySelector<HTMLElement>('button[aria-description^="Model:"]')?.click(),
  );
  await settle();
  await act(async () =>
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
      .find((item) => item.textContent.trim().startsWith("Two"))
      ?.click(),
  );
  await settle();

  for (const method of ["chats.update", "models.set_default"]) {
    expect(fake.calls.find((call) => call.method === method)?.params).toMatchObject(switched);
  }
});

test("/sidechat with a question opens the Side Chat tab and starts a side chat of this chat that asks it", async () => {
  let made: string | undefined;
  const fake = fakeConnection({
    snapshot: snapshot(),
    catalog: { trusted: true, context_files: [], skills: [] },
    answer: (method, params) => {
      if (method === "chats.create") made = String(params["id"]);

      if (method === "chats.list" && params["side"] === true) {
        return { chats: made === undefined ? [] : [sideRow(made)] };
      }

      return undefined;
    },
  });
  const host = await render(fake);

  await typeInComposer(host, "/sidechat Why the move?");
  await submit(mainComposer(host));

  expect(fake.calls.find((call) => call.method === "chats.create")?.params).toEqual({
    id: made,
    side_of: CHAT,
  });
  expect(fake.calls.find((call) => call.method === "chats.send")?.params).toMatchObject({
    chat: made,
    text: "Why the move?",
  });
  expect(fake.calls.some((call) => call.method === "commands.run")).toBe(false);

  const view = workbench.getView(FOLDER);
  expect(view.tabs.find((tab) => tab.id === view.active)?.kind).toBe("side");
  expect(view.expanded).toBe(true);

  const panel = host.querySelector('section[aria-label="Side Chat"]');
  expect(panel?.textContent).toContain("Why the move?");
  expect(panel?.querySelector('form[data-composer-frame="side-chat"]')).not.toBeNull();
});

test("Add to Chat puts the side chat's conversation in this chat's composer, after a reply", async () => {
  const fake = fakeConnection({
    snapshot: snapshot([], answered),
    children: [sideRow(SIDE)],
  });
  const host = await render(fake);

  await act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyJ", ctrlKey: true }));
  });
  await settle();

  const panel = host.querySelector<HTMLElement>('section[aria-label="Side Chat"]');
  if (panel === null) throw new Error("no Side Chat panel");

  await press(buttonNamed(panel, "Side Chats"));
  const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
    (candidate) => candidate.textContent === "Why the move?",
  );
  await act(async () => item?.click());
  await settle();

  const add = [...panel.querySelectorAll("button")].find(
    (button) => button.textContent === "Add to Chat",
  );
  if (add === undefined) throw new Error("no Add to Chat");
  await press(add);

  expect(mainComposer(host).textContent).toContain("Why the move?");
});

test("in a side chat, @Current conversation sends the chat beside it as it stands now", async () => {
  const fake = fakeConnection({
    snapshot: snapshot(),
    answer: (method, params) =>
      method === "chats.read" && params["chat"] === "chat_main"
        ? { chat: { id: "chat_main", title: "Main", held: false }, turns: answered, runs: [] }
        : undefined,
  });
  const host = await render(fake, { sideOf: "chat_main" });
  const form = host.querySelector<HTMLFormElement>('form[data-composer-frame="side-chat"]');
  const paragraph = form?.querySelector('[contenteditable="true"] p');

  if (form === null || paragraph === null || paragraph === undefined) {
    throw new Error("no side chat composer");
  }
  await act(async () => {
    paragraph.textContent = "@current-conversation what comes next?";
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  await submit(form);

  const sent = fake.calls.find((call) => call.method === "chats.send")?.params;
  expect(sent?.["chat"]).toBe(CHAT);
  expect(String(sent?.["text"])).toMatch(/^@excerpt\/\d+:\{.*\} what comes next\?$/u);
  expect(String(sent?.["text"])).toContain(
    JSON.stringify({
      source: { kind: "chat", session: "chat_main", title: "Main" },
      text: "User: Why the move?\n\nAssistant: To split the tests.",
    }),
  );
});

async function pressKey(host: HTMLElement, init: KeyboardEventInit): Promise<boolean> {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  await act(async () => {
    composerField(host).dispatchEvent(event);
  });

  return event.defaultPrevented;
}

test("what was typed in a chat is still there after leaving the chat and coming back", async () => {
  const fake = fakeConnection({ snapshot: snapshot() });
  const first = await render(fake);

  await typeInComposer(first, "half a thought");
  for (const unmount of mounted.splice(0)) unmount();

  const again = await render(fake);

  expect(composerField(again).textContent).toBe("half a thought");
});

test("Scroll to Bottom sits in the dock with the composer and puts the caret there without scrolling", async () => {
  const input: NonNullable<ChatScreenProps["inputRef"]> = { current: null };
  const host = await render(fakeConnection({ snapshot: snapshot() }), { inputRef: input });
  const button = mainComposer(host).parentElement?.querySelector<HTMLButtonElement>(
    '[data-slot="scroll-to-bottom"] button',
  );

  if (button == null || input.current === null) throw new Error("no scroll-to-bottom button");
  const focus = vi.spyOn(input.current, "focus");
  act(() => button.click());

  expect(focus).toHaveBeenCalledWith({ preventScroll: true });
});

test("Ctrl+Alt+Up recalls the chat's earlier prompts, and Ctrl+Alt+Down brings the draft back", async () => {
  const fake = fakeConnection({
    snapshot: snapshot([], [turnFor("First ask.", "a"), turnFor("Second ask.", "b")]),
  });
  const host = await render(fake);

  await typeInComposer(host, "mine");
  expect(await pressKey(host, { key: "ArrowUp", ctrlKey: true, altKey: true })).toBe(true);
  expect(composerField(host).textContent).toBe("Second ask.");
  await pressKey(host, { key: "ArrowUp", ctrlKey: true, altKey: true });
  expect(composerField(host).textContent).toBe("First ask.");
  expect(await pressKey(host, { key: "ArrowUp", ctrlKey: true, altKey: true })).toBe(false);
  await pressKey(host, { key: "ArrowDown", ctrlKey: true, altKey: true });
  await pressKey(host, { key: "ArrowDown", ctrlKey: true, altKey: true });
  expect(composerField(host).textContent).toBe("mine");
});

test("a queued message moves up before the one above it and down after the one below", async () => {
  const fake = fakeConnection({
    snapshot: {
      ...snapshot([
        { id: "entry_q1", delivery: "queue", text: "One." },
        { id: "entry_q2", delivery: "queue", text: "Two." },
        { id: "entry_q3", delivery: "queue", text: "Three." },
      ]),
      waiting_ids: ["entry_q1", "entry_q2", "entry_q3"],
    },
  });
  const host = await render(fake);
  const row = (id: string): HTMLElement => {
    const found = host.querySelector<HTMLElement>(`[data-queue-row="${id}"]`);

    if (found === null) throw new Error(`no row ${id}`);

    return found;
  };
  const button = (id: string, label: string): HTMLButtonElement | null =>
    row(id).querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);

  expect(button("entry_q1", "Move Up")).toBeNull();
  expect(button("entry_q3", "Move Down")).toBeNull();

  await act(async () => button("entry_q2", "Move Up")?.click());
  await act(async () => button("entry_q1", "Move Down")?.click());
  await act(async () => button("entry_q2", "Move Down")?.click());

  expect(
    fake.calls.filter((call) => call.method === "inbox.move").map((call) => call.params),
  ).toEqual([
    { chat: CHAT, item: "entry_q2", before: "entry_q1" },
    { chat: CHAT, item: "entry_q1", before: "entry_q3" },
    { chat: CHAT, item: "entry_q2" },
  ]);
});
