// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { ChatsChange, ChatsRow, ModelsView } from "@nyte-ai/sdk/server";
import { ServerError } from "@nyte-ai/sdk/server";
import { nextDraft } from "@nyte-ai/sdk/view";
import { MotionGlobalConfig } from "motion/react";
import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  CHAT,
  FOLDER,
  buttonNamed,
  composerField,
  fakeConnection,
  mainComposer,
  mounted,
  pick,
  press,
  render,
  settle,
  shot,
  snapshot,
  stubUpload,
  submit,
  turnFor,
  typeInComposer,
} from "./chat-screen-kit.tsx";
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

test("two untrusted folders are offered one after the other, each for one file: a .nyte/SYSTEM.md, a Codex config", async () => {
  const catalog = { trusted: false, context_files: [], skills: [] };
  const folders = [
    ["/work/first", ".nyte/SYSTEM.md"],
    ["/work/second", ".codex/config.toml"],
  ] as const;

  for (const [folder, file] of folders) {
    await render(
      fakeConnection({
        snapshot: { ...snapshot(), chat: { ...snapshot().chat, folder } },
        catalog,
        answer: (method, { path }) =>
          method === "files.stat" ? { exists: path === `${folder}/${file}` } : undefined,
      }),
    );
  }
  const asked = (): string =>
    [...document.body.querySelectorAll('[role="dialog"]')].map((each) => each.textContent).join();

  expect(asked()).toContain("/work/first");
  await press(buttonNamed(document.body, "Not Now"));
  expect(asked()).toContain("/work/second");
  expect(asked()).not.toContain("/work/first");
  await press(buttonNamed(document.body, "Not Now"));
  expect(asked()).toBe("");
});

test("a chat in the home folder is never offered trust, though it has a Codex config", async () => {
  await render(
    fakeConnection({
      snapshot: { ...snapshot(), chat: { ...snapshot().chat, folder: "/Users/me" } },
      catalog: { home: "/Users/me", trusted: false, context_files: [], skills: [] },
      answer: (method, { path }) =>
        method === "files.stat" ? { exists: path === "/Users/me/.codex/config.toml" } : undefined,
    }),
  );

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

test("stopping a job whose stop is already on its way says nothing", async () => {
  const fake = fakeConnection({
    snapshot: snapshot(),
    streams: { "terminals.watch": { cursor: "1", terminals: [jobTerminal] } },
    answer: (method) =>
      method === "activity.act" ? new ServerError("conflict", "being answered") : undefined,
  });
  const host = await render(fake, {
    activityRecords: [
      {
        id: JOB,
        app: "job",
        state: "working",
        title: "pnpm dev",
        chat: CHAT,
        actions: [{ id: "stop", label: "Stop" }],
      },
    ],
  });
  await press(buttonNamed(host, "Terminals"));
  await press(buttonNamed(host, "Stop pnpm dev"));

  expect(fake.calls.some((call) => call.method === "activity.act")).toBe(true);
  expect(host.textContent).not.toContain("The server no longer has this job.");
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

test("leaving a chat while an earlier prompt is recalled keeps the draft", async () => {
  const fake = fakeConnection({ snapshot: snapshot([], [turnFor("First ask.", "a")]) });
  const host = await render(fake);
  const recall = { key: "ArrowUp", ctrlKey: true, altKey: true };

  await typeInComposer(host, "my half draft");
  await pressKey(host, recall);
  expect(composerField(host).textContent).toBe("First ask.");
  for (const unmount of mounted.splice(0)) unmount();
  expect(composerDrafts.get(`chat:${CHAT}`).composer.document.text).toBe("my half draft");

  const back = await render(fake);
  await pressKey(back, recall);
  await typeInComposer(back, "First ask, again.");
  for (const unmount of mounted.splice(0)) unmount();
  expect(composerDrafts.get(`chat:${CHAT}`).composer.document.text).toBe(
    "First ask, again.\n\nmy half draft",
  );
});

test("a message whose send failed goes again under the same ID, and the next one under its own", async () => {
  const outcomes = [new ServerError("unavailable", "The connection was lost."), undefined];
  const fake = fakeConnection({
    snapshot: snapshot(),
    answer: (method) => (method === "chats.send" ? outcomes.shift() : undefined),
  });
  const host = await render(fake);

  await typeInComposer(host, "continue");
  await submit(mainComposer(host));
  expect(composerField(host).textContent).toBe("continue");
  await submit(mainComposer(host));
  await typeInComposer(host, "continue");
  await submit(mainComposer(host));

  const ids = fake.calls
    .filter((call) => call.method === "chats.send")
    .map((call) => call.params["id"]);
  expect(ids).toHaveLength(3);
  expect(ids[1]).toBe(ids[0]);
  expect(ids[2]).not.toBe(ids[0]);
});

test("a message the server is slow to take shows at the end of the transcript until it lands", async () => {
  const sent = Promise.withResolvers<object>();
  const fake = fakeConnection({
    snapshot: snapshot(),
    answer: (method) => (method === "chats.send" ? sent.promise : undefined),
  });
  const host = await render(fake);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

  try {
    composerDrafts.update(`chat:${CHAT}`, (draft) =>
      nextDraft(draft, {
        kind: "typed",
        document: { text: "Run the tests.", selectionStart: 0, selectionEnd: 0 },
      }),
    );
    await act(async () => undefined);
    await act(async () => {
      mainComposer(host).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    const transcript = host.querySelector('[data-testid="transcript"]');

    expect(transcript?.textContent).not.toContain("Run the tests.");
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(transcript?.textContent).toContain("Run the tests.");
    expect(transcript?.textContent).toContain("Not sent yet.");
    await act(async () => sent.resolve({}));
    expect(transcript?.textContent).not.toContain("Not sent yet.");
  } finally {
    vi.useRealTimers();
  }
});

test("a run that won't stop says so in plain words, and its button forces it", async () => {
  const ran = snapshot([], [turnFor("Fix the build.", "a")]);
  const fake = fakeConnection({
    snapshot: { ...ran, runs: ran.runs.map((run) => ({ ...run, status: "unresponsive" })) },
    answer: (method) =>
      method === "runs.stop"
        ? new ServerError("conflict", "run run_a is unresponsive: The engine didn't confirm.")
        : undefined,
  });
  const host = await render(fake);

  expect(mainComposer(host).textContent).toContain("The agent is still stopping.");
  expect(host.querySelector('[data-testid="transcript"]')?.textContent).toContain("Stopping…");
  await press(buttonNamed(host, "Force Stop"));
  expect(fake.calls.find((call) => call.method === "runs.stop")?.params).toMatchObject({
    force: true,
  });
  expect(mainComposer(host).textContent).not.toContain("run_a");
});

test("Enter says why a message can't go while the server is away", async () => {
  const host = await render(fakeConnection({ snapshot: snapshot() }), { disabled: true });

  await typeInComposer(host, "Fix the build.");
  await submit(mainComposer(host));
  expect(mainComposer(host).querySelector('[role="status"]')?.textContent).toBe(
    "Wait for the server to answer",
  );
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
