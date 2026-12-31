// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ChatsRow } from "@nyte-ai/sdk/server";
import { DEFAULT_SESSION_VIEW, nextDraft } from "@nyte-ai/sdk/view";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { App } from "../app.tsx";
import { composerDrafts } from "../composer/drafts.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { preferences } from "./sidebar-view.ts";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const DRAFT = "draft_handoff";

const TITLE = "Fix the draft -> working swap";

const MODELS = {
  connected: true,
  disabled: [],
  default: { model: { provider: "anthropic", id: "main" }, thinking: "high" },
  listings: [],
  providers: [
    {
      id: "anthropic",
      name: "Anthropic",
      kind: "api",
      configured: true,
      sign_in: [],
      accounts: [],
      models: [{ id: "main", name: "Main", context_window: 1000, max_tokens: 100 }],
    },
  ],
};

const DESK = {
  id: "desk_main",
  label: "Main",
  revision: 1,
  tabs: [
    {
      id: "tab_a",
      preview: false,
      layout: { root: { kind: "pane", id: "pane_a", content: { kind: "draft", draft: DRAFT } } },
    },
  ],
  benches: [],
};

const unmounts: (() => void)[] = [];

beforeEach(() => {
  vi.stubGlobal("requestIdleCallback", (callback: () => void) => setTimeout(callback, 0));
  vi.stubGlobal("cancelIdleCallback", (handle: ReturnType<typeof setTimeout>) =>
    clearTimeout(handle),
  );
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
});

afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount();
  composerDrafts.forget(`tab:${DRAFT}`);
  preferences.byStatus.set(false);
  preferences.sidebarView.set(DEFAULT_SESSION_VIEW);
  delete window.nyteShell;
  localStorage.clear();
  document.body.innerHTML = "";
  vi.useRealTimers();
});

interface Asked {
  readonly method: string;
  readonly params: Record<string, unknown>;
}

function fakeServer(
  chats: readonly ChatsRow[] = [],
  workspaces: readonly Record<string, unknown>[] = [],
) {
  const created = Promise.withResolvers<ChatsRow>();
  const send = Promise.withResolvers<object>();
  const calls: Asked[] = [];
  const first: Readonly<Record<string, unknown>> = {
    "chats.watch": { chats },
    "models.watch": MODELS,
    "desks.watch": { desks: [DESK] },
    "activity.watch": { records: [] },
    "workspaces.watch": { workspaces },
  };
  const state = { kind: "open", server: { name: "Studio" }, fit: "fits" };
  const stub = {
    state: { get: () => state, subscribe: () => () => undefined },
    supports: () => true,
    async *watch(method: string) {
      if (Object.hasOwn(first, method)) yield first[method];
      if (method === "chats.watch") yield { chats: [await created.promise, ...chats] };
      await new Promise(() => undefined);
    },
    call: (method: string, params: Record<string, unknown> & { readonly id: string }) => {
      const { id } = params;

      calls.push({ method, params });
      if (method === "chats.send") return send.promise;
      if (method !== "chats.create") return new Promise(() => undefined);
      const now = new Date().toISOString();

      created.resolve({
        id,
        title: TITLE,
        status: "running",
        created_at: now,
        updated_at: now,
        sequence: "1",
      });

      return Promise.resolve({});
    },
  };

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for the state, watches and calls the window makes.
  return { connection: stub as unknown as Connection, send, calls };
}

async function settle(): Promise<void> {
  await act(async () => {
    for (let index = 0; index < 40; index += 1) await Promise.resolve();
  });
}

const rows = () =>
  [
    ...document.querySelectorAll<HTMLElement>(
      '[data-testid="draft-row"], [data-testid="chat-row"]',
    ),
  ].map((row) => ({
    kind: row.dataset.testid,
    title: row.querySelector('[data-slot="row-label"]')?.textContent,
    selected: row.querySelector('[aria-current="page"]') !== null,
  }));

test.each(["chats", "status"] as const)(
  "in the %s list a sent draft and the chat it becomes never show two rows, and swap as soon as it is sent",
  async (list) => {
    preferences.byStatus.set(list === "status");
    preferences.sidebarView.set({ ...DEFAULT_SESSION_VIEW, grouping: "none" });
    const server = fakeServer();
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    composerDrafts.update(`tab:${DRAFT}`, (draft) =>
      nextDraft(draft, {
        kind: "typed",
        document: { text: TITLE, selectionStart: 0, selectionEnd: 0 },
      }),
    );
    vi.advanceTimersByTime(200);
    act(() => root.render(<App connection={server.connection} sharedDesk />));
    unmounts.push(() => act(() => root.unmount()));
    await settle();

    const draftRow = { kind: "draft-row", title: TITLE, selected: true };

    expect(rows()).toEqual([draftRow]);

    await act(async () =>
      host.querySelector<HTMLButtonElement>('[data-testid="send-button"]')?.click(),
    );
    await settle();
    expect(rows()).toEqual([draftRow]);

    server.send.resolve({});
    await settle();
    expect(rows()).toEqual([{ kind: "chat-row", title: TITLE, selected: true }]);
  },
);

const PROJECTS = [
  { id: "workspace_a", path: "/work/alpha", name: "alpha", exists: true, git: false },
  { id: "workspace_b", path: "/work/beta", name: "beta", exists: true, git: false },
];

const READ: ChatsRow = {
  id: "chat_read",
  title: "Read the pager",
  created_at: "2026-12-11T10:00:00Z",
  updated_at: "2026-12-11T10:00:00Z",
  sequence: "1",
};

async function open(connection: Connection): Promise<void> {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);

  act(() => root.render(<App connection={connection} sharedDesk />));
  unmounts.push(() => act(() => root.unmount()));
  await settle();
}

async function press(selector: string, text = ""): Promise<void> {
  const found = [...document.querySelectorAll<HTMLElement>(selector)].find((each) =>
    each.textContent.includes(text),
  );

  if (found === undefined) throw new Error(`no ${selector} ${text}`);
  act(() => found.click());
  await settle();
}

async function newChatIn(folder: string): Promise<void> {
  const label = [...document.querySelectorAll<HTMLElement>('[data-list-header=""]')].find(
    (each) => each.textContent === folder,
  );

  if (label === undefined) throw new Error(`no folder ${folder}`);
  act(() => {
    label.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 9, clientY: 9 }),
    );
  });
  await settle();
  await press('[role="menuitem"]', "New Chat");
}

async function writeDraft(text: string): Promise<void> {
  const paragraph = document.querySelector('form[data-composer-frame="new-chat"] p');

  if (paragraph === null) throw new Error("no composer paragraph");
  await act(async () => {
    paragraph.textContent = text;
    await vi.advanceTimersByTimeAsync(300);
  });
  await settle();
}

test("a draft goes to the project it was written for after another New Chat in another project", async () => {
  const server = fakeServer([], PROJECTS);
  await open(server.connection);
  await newChatIn("alpha");
  await writeDraft("Fix alpha");
  await newChatIn("beta");
  await writeDraft("Fix beta");

  const listing = document.querySelector("aside")?.textContent ?? "";
  const order = ["alpha", "Fix alpha", "beta", "Fix beta"].map((label) => listing.indexOf(label));

  expect(order).not.toContain(-1);
  expect(order).toEqual(order.toSorted((left, right) => left - right));

  await press('[data-testid="draft-row"] [data-slot="row-primary"]', "Fix alpha");
  await press('[data-testid="send-button"]');
  expect(server.calls.filter(({ method }) => method === "chats.create")).toMatchObject([
    { params: { folder: "/work/alpha" } },
  ]);
});

test("a chat that has started leaves the one opened meanwhile in its pane", async () => {
  const server = fakeServer([READ], PROJECTS);
  await open(server.connection);
  await newChatIn("alpha");
  await writeDraft("Fix alpha");
  await press('[data-testid="send-button"]');
  await press('[data-testid="chat-row"] [data-slot="row-primary"]', READ.title);
  server.send.resolve({});
  await settle();

  expect(server.calls.some(({ method }) => method === "chats.send")).toBe(true);
  expect(
    document.querySelector('[data-nyte-pane][data-focused="true"]')?.getAttribute("aria-label"),
  ).toBe(READ.title);
});

test("Open Folder on a folder that is a project already adds nothing", async () => {
  const picked = { path: "/work/beta" };
  Object.assign(window, {
    nyteShell: { ...getShellBridge(), pickFolder: async () => picked.path },
  });
  const server = fakeServer([], PROJECTS);
  const added = (): unknown[] => server.calls.filter(({ method }) => method === "workspaces.add");
  await open(server.connection);
  await press('form[data-composer-frame="new-chat"] button', "Workspace: ");
  await press('[role="menuitem"]', "Open Folder…");
  expect(added()).toEqual([]);

  picked.path = "/work/gamma";
  await press('form[data-composer-frame="new-chat"] button', "Workspace: ");
  await press('[role="menuitem"]', "Open Folder…");
  expect(added()).toMatchObject([{ params: { path: "/work/gamma" } }]);
});

async function passFrames(): Promise<void> {
  await act(async () => {
    for (let frame = 0; frame < 3; frame += 1) {
      await new Promise((resolve) => {
        requestAnimationFrame(resolve);
      });
    }
  });
}

test("a chat opened from the sidebar has the keyboard in its composer, and a double click keeps it in the name", async () => {
  await open(fakeServer([READ]).connection);
  const row = document.querySelector<HTMLElement>(
    '[data-testid="chat-row"] [data-slot="row-primary"]',
  );

  if (row === null) throw new Error("no chat row");
  row.focus();
  act(() => row.click());
  await settle();
  await passFrames();
  expect(document.activeElement?.closest("form[data-composer-frame]")).not.toBeNull();

  act(() => row.focus());
  act(() => {
    row.click();
    row.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  });
  await settle();
  await passFrames();
  expect(document.activeElement?.getAttribute("aria-label")).toBe(`Rename ${READ.title}`);
});
