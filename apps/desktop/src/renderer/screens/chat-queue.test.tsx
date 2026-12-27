// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ChatsChange, ChatsRunView, StoreItem } from "@nyte-ai/sdk/server";
import { ServerError } from "@nyte-ai/sdk/server";
import { MotionGlobalConfig } from "motion/react";
import { act, Activity } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test } from "vitest";
import { ChatScreen } from "./chat-screen.tsx";
import { composerDrafts } from "../composer/drafts.ts";
import type { ChatScreenProps } from "./chat-screen.tsx";
import {
  buttonNamed,
  composerField,
  mainComposer,
  settle,
  turnFor,
  typeInComposer,
  shot,
} from "./chat-screen-kit.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const CHAT = "chat_parent";

interface Fake {
  readonly calls: { readonly method: string; readonly params: Record<string, unknown> }[];
  readonly connection: Connection;
  readonly push: (change: ChatsChange) => void;
}

function fakeConnection(options: {
  readonly snapshot: ChatsChange;
  readonly answer?: (method: string, params: Record<string, unknown>) => unknown;
}): Fake {
  const calls: Fake["calls"] = [];
  const changes = [options.snapshot];
  const wakes = new Set<() => void>();
  const stub = {
    state: {
      get: () => ({
        kind: "open",
        server: { id: "server", name: "Studio", version: "1", build: "1", schema: "s" },
        fit: "fits",
      }),
      subscribe: () => () => undefined,
    },
    outbox: {},
    supports: () => true,
    wake: () => undefined,
    close: () => undefined,
    watch: (method: string, _params: unknown, call?: { signal?: AbortSignal }) => ({
      [Symbol.asyncIterator]: () => {
        let at = changes.length - 1;

        return {
          next: async (): Promise<IteratorResult<unknown>> => {
            for (;;) {
              const change = method === "turns.watch" ? changes[at] : undefined;

              if (change !== undefined) {
                at += 1;

                return { value: change, done: false };
              }

              if (call?.signal?.aborted === true) return { value: undefined, done: true };
              await new Promise<void>((resolve) => {
                wakes.add(resolve);
                call?.signal?.addEventListener("abort", () => resolve());
              });
            }
          },
        };
      },
    }),
    call: (method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });
      const answered = options.answer?.(method, params);

      if (answered instanceof Error) return Promise.reject(answered);

      if (answered !== undefined) return Promise.resolve(answered);

      return Promise.resolve({ chats: [] });
    },
  };

  return {
    calls,
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for the calls and watches the chat screen makes.
    connection: stub as unknown as Connection,
    push: (change) => {
      changes.push(change);
      for (const wake of wakes) wake();
    },
  };
}

function working(inbox: readonly StoreItem[], held = false): ChatsChange {
  const turn = turnFor("Fix the reconnect loop.", "a");

  return {
    read_through: "0",
    chat: { id: CHAT, title: "Parent", held },
    turns: [turn],
    runs: [{ id: turn.run, status: held ? "stopped" : "running", created_at: turn.created_at }],
    inbox: [...inbox],
    waiting_ids: inbox.map((item) => item.id),
  };
}

const mounted: (() => void)[] = [];

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  MotionGlobalConfig.skipAnimations = true;
  MotionGlobalConfig.useManualTiming = true;
});

afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
  composerDrafts.forget(`chat:${CHAT}`);
  document.body.innerHTML = "";
});

async function render(fake: Fake, props: Partial<ChatScreenProps> = {}): Promise<HTMLElement> {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  act(() =>
    root.render(
      <ChatScreen
        connection={fake.connection}
        chatId={CHAT}
        modelsView={undefined}
        activityRecords={[]}
        {...props}
      />,
    ),
  );
  mounted.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  await settle();

  return host;
}

async function pressEnter(host: HTMLElement): Promise<void> {
  await act(async () => {
    composerField(host).dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
    );
  });
  await settle();
}

function queuedTray(host: HTMLElement): string {
  return (
    host.querySelector('[role="list"][aria-label="Queued messages"]')?.closest('[data-slot="tray"]')
      ?.textContent ?? ""
  );
}

function queueRow(host: HTMLElement, id: string): HTMLElement {
  const found = host.querySelector<HTMLElement>(`[data-queue-row="${id}"]`);

  if (found === null) throw new Error(`no row ${id}`);

  return found;
}

async function press(host: ParentNode, name: string): Promise<void> {
  const button = host.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`);

  if (button === null) throw new Error(`no button ${name}`);
  await act(async () => {
    button.click();
  });
  await settle();
}

function called(fake: Fake, method: string): unknown[] {
  return fake.calls.filter((call) => call.method === method).map((call) => call.params);
}

const first: StoreItem = { id: "entry_q1", delivery: "queue", text: "Then add a test." };
const second: StoreItem = { id: "entry_q2", delivery: "queue", text: "And update the changelog." };

test("Steer on a queued row makes that message a steer while the run works, with its whole text and its files", async () => {
  const kept = { path: "/srv/kept.png", name: "kept.png", mime: "image/png", size: 1 };
  const long = "Describe the token port. ".repeat(60);
  const clipped: StoreItem = { ...second, text: long.slice(0, 1024), clipped: long.length };
  const fake = fakeConnection({
    snapshot: working([{ ...first, files: [kept] }, clipped]),
    answer: (method, params) =>
      method === "chats.read" && params["full_inbox"] === true
        ? working([first, { ...second, text: long }])
        : undefined,
  });
  const host = await render(fake);

  await press(queueRow(host, first.id), "Steer");
  await press(queueRow(host, second.id), "Steer");

  expect(called(fake, "inbox.edit")).toEqual([
    {
      chat: CHAT,
      item: first.id,
      text: first.text,
      files: [{ path: kept.path }],
      delivery: "steer",
    },
    { chat: CHAT, item: second.id, text: long, files: [], delivery: "steer" },
  ]);
  expect(called(fake, "inbox.deliver")).toEqual([]);
  expect(queueRow(host, first.id).querySelector('[role="status"]')?.textContent).toBe("Sending…");
  expect(queueRow(host, first.id).querySelector("button")).toBeNull();

  await act(async () => fake.push(working([{ ...clipped, delivery: "steer" }])));
  await settle();

  expect(host.querySelector("[data-queue-row]")).toBeNull();
});

test("a queue held by a failure says why, and goes back to the plain words once a later run has ended", async () => {
  const held = working([first], true);
  const ended = (run: Partial<ChatsRunView>): ChatsChange => ({
    ...held,
    runs: held.runs.map((each) => ({ ...each, ended_at: each.created_at, ...run })),
  });
  const fake = fakeConnection({ snapshot: ended({ status: "failed", failure: "auth" }) });
  const host = await render(fake);

  expect(queuedTray(host)).toContain("1 queued message · Held since the sign-in was refused");
  expect(queueRow(host, first.id).querySelector('button[aria-label="Send Now"]')).not.toBeNull();

  await act(async () => fake.push(ended({ status: "completed" })));
  await settle();
  expect(queuedTray(host)).toContain("1 queued message · Held until your next message");
});

test("after Stop the tray says the inbox is held and lists the steer that never landed, and Send Now delivers what waits", async () => {
  const steer: StoreItem = { id: "entry_s1", delivery: "steer", text: "Stop after 5 attempts." };
  const fake = fakeConnection({ snapshot: working([first, steer], true) });
  const host = await render(fake);

  expect(queuedTray(host)).toContain("2 queued messages · Held until your next message");
  expect(queuedTray(host)).not.toContain("Enter to steer");
  expect([...host.querySelectorAll("[data-queue-row]")].map((row) => row.textContent)).toEqual([
    steer.text,
    first.text,
  ]);
  expect(host.querySelector('[data-row-key="steer:entry_s1"]')).toBeNull();
  expect(host.querySelector('button[aria-label="Steer"]')).toBeNull();

  await pressEnter(host);
  await press(queueRow(host, first.id), "Send Now");
  await press(queueRow(host, steer.id), "Remove Queued Message");

  expect(called(fake, "inbox.deliver")).toEqual([{ chat: CHAT }]);
  expect(called(fake, "inbox.edit")).toMatchObject([{ item: first.id, delivery: "steer" }]);
  expect(called(fake, "inbox.remove")).toEqual([{ chat: CHAT, item: steer.id }]);
});

test("a steer that hasn't landed is in the transcript as it was written, with nothing to edit or remove it", async () => {
  const steer: StoreItem = { id: "entry_s1", delivery: "steer", text: "Skip the iPad." };
  const fake = fakeConnection({ snapshot: working([steer]) });
  const host = await render(fake);
  const pending = host.querySelector<HTMLElement>('[data-row-key="prompt:entry_s1"]');
  if (pending === null) throw new Error("no pending steer");

  expect(pending.textContent).toContain(steer.text);
  expect(pending.querySelector("button")).toBeNull();
  expect(host.querySelector("[data-queue-row]")).toBeNull();
});

test("Stop leaves the steers it sends on in the transcript while the run stops, and the tray holds only what was queued", async () => {
  const steer: StoreItem = { id: "entry_s1", delivery: "steer", text: "Stop after 5 attempts." };
  const held = working([first, steer], true);
  const stopping = (run: Partial<ChatsRunView>): ChatsChange => ({
    ...held,
    runs: held.runs.map((each) => ({ ...each, status: "stopping", ...run })),
  });
  const fake = fakeConnection({ snapshot: stopping({ steers_free: true }) });
  const host = await render(fake);
  const rows = (): (string | null)[] =>
    [...host.querySelectorAll("[data-queue-row]")].map((row) => row.textContent);

  expect(host.querySelector('[data-row-key="prompt:entry_s1"]')?.textContent).toContain(steer.text);
  expect(rows()).toEqual([first.text]);
  expect(queuedTray(host)).toContain("1 queued message · Held until your next message");

  await act(async () => fake.push(stopping({})));
  await settle();
  expect(host.querySelector('[data-row-key="prompt:entry_s1"]')).toBeNull();
  expect(rows()).toEqual([steer.text, first.text]);
});

test("Enter in an empty composer steers the first queued message, and the tray promises it only while it would", async () => {
  const fake = fakeConnection({ snapshot: working([first, second]) });
  const host = await render(fake);

  expect(queuedTray(host)).toContain("2 queued messages · Enter to steer");

  await typeInComposer(host, "half a thought");
  expect(queuedTray(host)).not.toContain("Enter to steer");

  await typeInComposer(host, "");
  await pressEnter(host);

  expect(called(fake, "inbox.edit")).toMatchObject([{ item: first.id, delivery: "steer" }]);
  expect(called(fake, "chats.send")).toEqual([]);
  expect(queuedTray(host)).not.toContain("Enter to steer");
});

test("with a question up, Enter in the empty composer steers what is queued, and not once it answers", async () => {
  const activityRecords: ChatScreenProps["activityRecords"] = [
    {
      id: "run_a/question_1",
      app: "agent",
      state: "blocked",
      kind: "question",
      chat: CHAT,
      questions: [{ question: "Which database?", options: [{ label: "Postgres" }] }],
    },
  ];
  const fake = fakeConnection({ snapshot: working([first]) });
  const host = await render(fake, { activityRecords });

  await act(async () => buttonNamed(host, "Type Answer").click());
  expect(queuedTray(host)).toContain("1 queued message");
  expect(queuedTray(host)).not.toContain("Enter to steer");
  await pressEnter(host);
  expect(called(fake, "inbox.edit")).toEqual([]);

  await press(host, "Stop Answering");
  expect(queuedTray(host)).toContain("Enter to steer");
  await pressEnter(host);
  expect(called(fake, "inbox.edit")).toHaveLength(1);
});

test("a steer or a remove the server refuses says so on its row and keeps the message", async () => {
  let refuse: (cause: Error) => void = () => undefined;
  const removing = new Promise((_resolve, reject) => {
    refuse = reject;
  });
  const fake = fakeConnection({
    snapshot: working([first, second]),
    answer: (method) =>
      method === "inbox.edit"
        ? new ServerError("unavailable", "the server is restarting")
        : method === "inbox.remove"
          ? removing
          : undefined,
  });
  const host = await render(fake);

  await press(queueRow(host, first.id), "Steer");
  await press(queueRow(host, second.id), "Remove Queued Message");

  expect(queueRow(host, first.id).querySelector('[role="alert"]')?.textContent).toBe(
    "Couldn't steer: the server is restarting",
  );
  expect(queueRow(host, first.id).querySelector('button[aria-label="Steer"]')).not.toBeNull();
  expect(queueRow(host, second.id).querySelector('[role="status"]')?.textContent).toBe(
    "Cancelling…",
  );
  expect(queueRow(host, second.id).querySelector("button")).toBeNull();

  await act(async () => refuse(new ServerError("unavailable", "the server is restarting")));
  await settle();

  expect(queueRow(host, second.id).querySelector('[role="alert"]')?.textContent).toBe(
    "Couldn't cancel: the server is restarting",
  );
  expect(queueRow(host, second.id).textContent).toContain(second.text);
});

test.each([
  {
    name: "landed",
    after: {
      ...working([]),
      turns: [
        turnFor("Fix the reconnect loop.", "a"),
        { ...turnFor(first.text, "b"), id: first.id },
      ],
    },
    notice: "That message was already sent.",
  },
  { name: "was removed", after: working([]), notice: "That message is no longer queued." },
])("a queued message that $name while open for editing says which", async ({ after, notice }) => {
  const fake = fakeConnection({
    snapshot: working([first]),
  });
  const host = await render(fake);

  await press(queueRow(host, first.id), "Edit Queued Message");
  expect(mainComposer(host).textContent).toContain("Editing queued message");

  await act(async () => fake.push(after));
  await settle();

  expect(mainComposer(host).querySelector('[role="alert"]')?.textContent).toBe(notice);
  expect(mainComposer(host).textContent).not.toContain("Editing queued message");
});

test("editing a queued message the watch clipped opens all of it, and saving sends all of it", async () => {
  const long = "Describe the token port. ".repeat(60).trim();
  const clipped: StoreItem = { ...first, text: long.slice(0, 1024), clipped: long.length };
  const fake = fakeConnection({
    snapshot: working([clipped]),
    answer: (method, params) =>
      method === "chats.read" && params["full_inbox"] === true
        ? working([{ ...first, text: long }])
        : undefined,
  });
  const host = await render(fake);

  await press(queueRow(host, first.id), "Edit Queued Message");

  expect(composerField(host).textContent).toBe(long);

  await pressEnter(host);

  expect(called(fake, "inbox.edit")).toMatchObject([{ item: first.id, text: long }]);
});

test("a queued message open for editing stays open while its tab is hidden, and saving still edits it", async () => {
  const fake = fakeConnection({ snapshot: working([first]) });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const show = async (mode: "visible" | "hidden"): Promise<void> => {
    act(() =>
      root.render(
        <Activity mode={mode}>
          <ChatScreen
            connection={fake.connection}
            chatId={CHAT}
            modelsView={undefined}
            activityRecords={[]}
            visible={mode === "visible"}
          />
        </Activity>,
      ),
    );
    await settle();
  };
  mounted.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  await show("visible");
  await press(queueRow(host, first.id), "Edit Queued Message");
  await typeInComposer(host, "Test on both platforms.");

  await show("hidden");
  await show("visible");
  await pressEnter(host);

  expect(called(fake, "inbox.edit")).toMatchObject([
    { item: first.id, text: "Test on both platforms." },
  ]);
  expect(called(fake, "chats.send")).toEqual([]);
});

test("saving an edited queued message follows the transcript to its end", async () => {
  const fake = fakeConnection({ snapshot: working([first]) });
  const host = await render(fake);
  const viewport = host.querySelector<HTMLElement>('[data-nyte-scrollport="balanced"]');

  if (viewport === null) throw new Error("no transcript viewport");
  Object.defineProperty(viewport, "scrollHeight", { configurable: true, value: 1000 });
  Object.defineProperty(viewport, "clientHeight", { configurable: true, value: 400 });
  viewport.scrollTop = 0;

  await press(queueRow(host, first.id), "Edit Queued Message");
  expect(viewport.scrollTop).toBe(0);

  await pressEnter(host);

  expect(called(fake, "inbox.edit")).toHaveLength(1);
  expect(viewport.scrollTop).toBe(600);
});

test("the tray counts every waiting message, not only the ten the watch sends", async () => {
  const ten = Array.from({ length: 10 }, (_unused, index): StoreItem => ({
    id: `entry_q${String(index)}`,
    delivery: "queue",
    text: `Then fix test ${String(index)}.`,
  }));
  const fake = fakeConnection({ snapshot: { ...working(ten), waiting: 12 } });
  const host = await render(fake);

  expect(queuedTray(host)).toContain("12 queued messages");
  expect(host.querySelectorAll("[data-queue-row]")).toHaveLength(10);
});

test("Escape stops the run when nothing has the keyboard, and not while something else does", async () => {
  const fake = fakeConnection({ snapshot: working([]) });
  await render(fake);
  const stops = (): number => fake.calls.filter((call) => call.method === "runs.stop").length;
  const escape = async (): Promise<void> => {
    await act(async () => {
      (document.activeElement ?? document.body).dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    });
    await settle();
  };
  const button = document.createElement("button");
  document.body.append(button);
  button.focus();
  await escape();
  expect(stops()).toBe(0);

  button.blur();
  await escape();
  expect(stops()).toBe(1);
});

test("a message taken back while no window was there goes into the draft when the chat is opened", async () => {
  const left: ChatsChange = {
    ...working([]),
    turns: [],
    runs: [],
    withdrawn: [{ id: "entry_l", text: "Fix the reconnect loop.", files: [shot] }],
  };
  const fake = fakeConnection({ snapshot: left });
  const host = await render(fake);

  expect(composerField(host).textContent).toBe("Fix the reconnect loop.");
  expect(mainComposer(host).querySelector('img[alt="shot.png"]')).not.toBeNull();
  expect(called(fake, "inbox.release")).toEqual([{ chat: CHAT, items: ["entry_l"] }]);

  await act(async () => fake.push({ ...left, withdrawn: undefined }));
  await settle();
  expect(composerField(host).textContent).toBe("Fix the reconnect loop.");
});

test("Stop on a run that answered nothing puts its message and files back ahead of what was typed since", async () => {
  const note = { path: "/srv/note.txt", name: "note.txt", mime: "text/plain", size: 4 };
  const fake = fakeConnection({
    snapshot: working([]),
    answer: (method) =>
      method === "runs.stop"
        ? { withdrawn: [{ id: "entry_a", text: "Fix the reconnect loop.", files: [note, shot] }] }
        : undefined,
  });
  const host = await render(fake);

  await typeInComposer(host, "and the retry");
  await act(async () => {
    mainComposer(host).querySelector<HTMLButtonElement>('[data-testid="stop-button"]')?.click();
  });
  await settle();

  expect(fake.calls.find((call) => call.method === "runs.stop")?.params).toEqual({
    chat: CHAT,
    run: "run_a",
    keep: true,
  });
  expect(called(fake, "inbox.release")).toEqual([{ chat: CHAT, items: ["entry_a"] }]);
  expect(composerField(host).textContent).toBe("Fix the reconnect loop.and the retry");
  expect(mainComposer(host).textContent).toContain("note.txt");
  expect(mainComposer(host).querySelector('img[alt="shot.png"]')).not.toBeNull();
});
