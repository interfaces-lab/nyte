// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ChatsRow } from "@nyte-ai/sdk/server";
import { MotionGlobalConfig } from "motion/react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { App, describeRefusal } from "./app.tsx";
import { chooseDraftFolder } from "./composer/draft-folder.ts";
import { getShellBridge } from "./lib/shell-bridge.ts";
import { DEFAULT_SESSION_VIEW } from "@nyte-ai/sdk/view";
import { preferences } from "./sidebar/sidebar-view.ts";
import { workbench } from "./workbench/store.ts";
import { mainComposer, submit, typeInComposer } from "./screens/chat-screen-kit.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const AT = "2026-12-11T14:00:00Z";

const FOLDER = "/work/nyte";

const chat = (id: string, title: string, change: Partial<ChatsRow> = {}): ChatsRow => ({
  id: `chat_${id}`,
  title,
  folder: FOLDER,
  created_at: AT,
  updated_at: AT,
  sequence: "1",
  ...change,
});

type Answer = (params: Readonly<Record<string, unknown>>) => unknown;

interface Fake {
  readonly connection: Connection;
  readonly calls: { readonly method: string; readonly params: unknown }[];
  readonly send: (chats: readonly ChatsRow[]) => Promise<void>;
}

const OPEN = {
  kind: "open",
  server: { id: "server", name: "Studio", version: "1", build: "1", schema: "s" },
  fit: "fits",
} as const;

const FEEDS: Readonly<Record<string, unknown>> = {
  "activity.watch": { records: [] },
  "workspaces.watch": {
    workspaces: [{ id: "workspace_a", path: FOLDER, name: "nyte", exists: true, git: false }],
  },
  "settings.watch": { settings: [] },
};

function chooseLastFolder(folder: string): void {
  const key = "nyte:composer:folder:v1";

  localStorage.setItem(key, JSON.stringify(folder));
  window.dispatchEvent(new StorageEvent("storage", { key, storageArea: localStorage }));
}

function panes(contents: readonly unknown[]): unknown {
  const nodes = contents.map((content, at) => ({
    kind: "pane",
    id: `pane-${String(at)}`,
    content,
  }));

  return nodes.length === 1
    ? nodes[0]
    : {
        kind: "split",
        id: "split",
        direction: "row",
        children: nodes.map((node) => ({ node, size: 1 })),
      };
}

function fakeServer(
  first: readonly ChatsRow[],
  shown: readonly unknown[],
  answers: Readonly<Record<string, Answer>> = {},
): Fake {
  let chats = first;
  const calls: { method: string; params: unknown }[] = [];
  const waiting = new Set<() => void>();
  const desk = {
    id: "desk_main",
    label: "Main",
    revision: 1,
    tabs: [{ id: "tab", preview: false, layout: { root: panes(shown) } }],
    benches: [],
  };
  const stub = {
    state: { get: () => OPEN, subscribe: () => () => undefined },
    supports: () => true,
    async *watch(
      method: string,
      params: Readonly<Record<string, unknown>>,
      call?: { readonly signal?: AbortSignal },
    ) {
      const answer = answers[method];

      if (method === "desks.watch") yield { desks: [desk] };
      else if (answer !== undefined) yield answer(params);
      else if (FEEDS[method] !== undefined) yield FEEDS[method];

      while (call?.signal?.aborted !== true) {
        if (method === "chats.watch") yield { chats };
        await new Promise<void>((resolve) => {
          waiting.add(resolve);
          call?.signal?.addEventListener("abort", () => resolve());
        });
      }
    },
    call: (method: string, params: Readonly<Record<string, unknown>>) => {
      calls.push({ method, params });
      const answer = answers[method];

      return answer === undefined
        ? new Promise(() => undefined)
        : Promise.resolve().then(() => answer(params));
    },
  };

  return {
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the state, watches and calls the window makes
    connection: stub as unknown as Connection,
    calls,
    send: async (next) => {
      chats = next;
      for (const wake of waiting) wake();
      waiting.clear();
      await settle();
    },
  };
}

const mounted: (() => void)[] = [];

let hear: ((command: string) => void) | undefined;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  MotionGlobalConfig.skipAnimations = true;
  vi.stubGlobal("requestIdleCallback", (callback: () => void) => setTimeout(callback, 0));
  vi.stubGlobal("cancelIdleCallback", (handle: number) => clearTimeout(handle));
  Object.assign(window, {
    nyteShell: {
      ...getShellBridge(),
      onMenuCommand: (listener: (command: string) => void) => {
        hear = listener;

        return () => undefined;
      },
    },
  });
});

afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
  document.body.replaceChildren();
  delete window.nyteShell;
  localStorage.clear();
  preferences.sidebarView.set(DEFAULT_SESSION_VIEW);
  vi.unstubAllGlobals();
});

async function settle(): Promise<void> {
  for (let turn = 0; turn < 8; turn += 1) {
    await act(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 5);
      });
    });
  }
}

async function open(fake: Fake, initialSidebarOpen = true): Promise<void> {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);

  act(() =>
    root.render(
      <App connection={fake.connection} initialSidebarOpen={initialSidebarOpen} sharedDesk />,
    ),
  );
  mounted.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  await settle();
}

const find = (selector: string, text: string): HTMLElement => {
  const found = [...document.querySelectorAll<HTMLElement>(selector)].findLast((each) =>
    (each.getAttribute("aria-label") ?? each.textContent).startsWith(text),
  );

  if (found === undefined) throw new Error(`no ${selector} reading ${text}`);

  return found;
};

const press = async (selector: string, text: string): Promise<void> => {
  act(() => find(selector, text).click());
  await settle();
};

const command = async (name: string): Promise<void> => {
  act(() => hear?.(name));
  await settle();
};

const rowNamed = (title: string): HTMLElement => {
  const row = [...document.querySelectorAll<HTMLElement>('[data-testid="chat-row"]')].find((each) =>
    each.textContent.includes(title),
  );

  if (row === undefined) throw new Error(`no row ${title}`);

  return row;
};

const openMenu = async (element: Element | null): Promise<void> => {
  act(() => {
    element?.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 9, clientY: 9 }),
    );
  });
  await settle();
};

const menuItems = (): string[] =>
  [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].map((item) =>
    item.textContent.replace(/⇧⌘A|CtrlShiftA|Ctrl\+Shift\+A/u, ""),
  );

const chatPanes = (): HTMLElement[] => [
  ...document.querySelectorAll<HTMLElement>("[data-nyte-stage-chat] [data-nyte-pane]"),
];

const showing = (id: string) => ({ kind: "chat", chat: `chat_${id}` });

const draft = (id: string) => ({ kind: "draft", draft: id });

test("⌘W with the keyboard in the workbench closes its tab and leaves the panes", async () => {
  await open(fakeServer([chat("a", "Fix it")], [showing("a"), draft("d")]));
  act(() => {
    for (const id of ["one", "two"]) {
      workbench.dispatch(FOLDER, { kind: "add", tab: { id, kind: "side" }, activate: true });
    }
  });
  await settle();
  document.getElementById(`${FOLDER}-tab-two`)?.focus();
  await command("close-pane");
  expect(workbench.getView(FOLDER).tabs.map((tab) => tab.id)).toEqual(["one"]);
  expect(chatPanes()).toHaveLength(2);

  act(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    workbench.dispatch(FOLDER, { kind: "close", id: "one" });
  });
});

test("the keyboard goes to the composer when the control that had it is gone", async () => {
  await open(fakeServer([chat("a", "Fix it")], [showing("a")]));
  act(() => {
    workbench.dispatch(FOLDER, { kind: "add", tab: { id: "one", kind: "side" }, activate: true });
  });
  await settle();
  document.getElementById(`${FOLDER}-tab-one`)?.focus();
  expect(document.activeElement?.id).toBe(`${FOLDER}-tab-one`);

  act(() => workbench.dispatch(FOLDER, { kind: "close", id: "one" }));
  await settle();
  expect(document.activeElement?.closest("form[data-composer-frame]")).not.toBeNull();
});

test("Enter that accepts composed text leaves a chat's name open, and the next one saves it", async () => {
  const fake = fakeServer([chat("a", "Fix it")], [showing("a")]);

  await open(fake);
  act(() => {
    rowNamed("Fix it")
      .querySelector('[data-slot="row-primary"]')
      ?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  });
  const field = (): HTMLInputElement | null =>
    document.querySelector('input[aria-label="Rename Fix it"]');
  const enter = (isComposing: boolean): void =>
    act(() => {
      field()?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, isComposing }),
      );
    });

  enter(true);
  expect(field()).not.toBeNull();
  enter(false);
  expect(field()).toBeNull();
});

test("/rename without a title opens the name in the pane's header, and with one the server renames the chat", async () => {
  const fake = fakeServer([chat("a", "Fix it")], [showing("a")], {
    "turns.watch": () => ({
      read_through: "1",
      chat: { id: "chat_a", title: "Fix it", folder: FOLDER, held: false },
      turns: [],
      runs: [],
      inbox: [],
    }),
    "catalog.watch": () => ({ trusted: true, context_files: [], skills: [] }),
    "commands.list": () => ({
      commands: [{ name: "rename", description: "Rename", source: "server" }],
    }),
    "commands.run": () => ({}),
  });

  await open(fake);
  const [pane] = chatPanes();

  if (pane === undefined) throw new Error("no chat pane");
  const ran = () => fake.calls.filter((call) => call.method === "commands.run");

  await typeInComposer(pane, "/rename Billing export");
  await submit(mainComposer(pane));
  expect(ran()).toMatchObject([
    { params: { chat: "chat_a", name: "rename", text: "Billing export" } },
  ]);

  await typeInComposer(pane, "/rename");
  await submit(mainComposer(pane));
  expect(ran()).toHaveLength(1);
  const field = pane.querySelector<HTMLInputElement>('input[aria-label="Rename Fix it"]');

  expect(field).not.toBeNull();
  expect(document.activeElement).toBe(field);
});

test("the sidebar row's menu offers the title's actions but Pin and Archive", async () => {
  await open(fakeServer([chat("a", "Fix it")], [showing("a")]));
  await press("button", "Chat Actions");
  const title = menuItems();

  expect(title).toEqual([
    "Pin Chat",
    "Rename Chat…",
    "Fork Chat",
    "Copy",
    "Archive Chat",
    "Delete Chat…",
  ]);
  act(() => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
  });
  await settle();
  await openMenu(rowNamed("Fix it"));
  expect(menuItems()).toEqual([
    "Open to the Side",
    ...title.filter((item) => item !== "Pin Chat" && item !== "Archive Chat"),
  ]);
});

test("Archive Chat in the menu bar archives the open chat", async () => {
  const fake = fakeServer([chat("a", "Fix it")], [showing("a")]);

  await open(fake);
  await command("archive-chat");
  expect(fake.calls).toContainEqual({
    method: "chats.archive",
    params: { chat: "chat_a", archived: true },
  });
});

test("a chat the sidebar hasn't loaded keeps its title, its menu and the way to its parent", async () => {
  const header = {
    id: "chat_child",
    title: "Map the tokens",
    folder: FOLDER,
    held: false,
    parent: { chat: "chat_a", run: "run_1", call: "call_1" },
  };

  await open(
    fakeServer([chat("a", "Fix it")], [showing("child")], {
      "turns.watch": () => ({ read_through: "1", chat: header, turns: [], runs: [], inbox: [] }),
    }),
  );
  expect(chatPanes()[0]?.textContent).toContain("Map the tokens");
  expect(find("button", "Chat Actions")).toBeDefined();
  expect(find("button", "Back to parent chat")).toBeDefined();
});

test.each([
  { has: "a folder of its own", folder: "/work/own" },
  { has: "no folder", folder: undefined },
])("until a chat with $has is read, nothing follows the last folder", async ({ folder }) => {
  const last = "/work/last";
  const read = Promise.withResolvers<unknown>();
  const followed: string[] = [];
  const follow =
    (method: string, value: unknown): Answer =>
    (params) => {
      if (JSON.stringify(params).includes(last)) followed.push(method);

      return value;
    };
  const later = new Promise(() => undefined);
  const skill = { name: "lint", description: "", scope: "project", path: "/lint" };
  chooseLastFolder(last);

  const fake = fakeServer([chat("a", "Fix it")], [showing("child")], {
    "turns.watch": () => read.promise,
    "catalog.watch": follow("catalog.watch", {
      trusted: false,
      context_files: [],
      skills: [skill],
    }),
    "files.watch": follow("files.watch", later),
    "git.watch": follow("git.watch", later),
    "workspaces.watch": () => ({
      workspaces: [{ id: "workspace_last", path: last, name: "last", exists: true, git: false }],
    }),
  });
  await open(fake);

  expect(followed).toEqual([]);
  expect(JSON.stringify(fake.calls)).not.toContain(last);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(chatPanes()[0]?.textContent).not.toContain("last");
  expect(document.querySelector('[aria-current="location"]')).toBeNull();
  expect(find("button", "Host: Studio")).toBeDefined();

  read.resolve({
    read_through: "1",
    chat: { id: "chat_child", title: "Map the tokens", held: false, folder },
    turns: [],
    runs: [],
    inbox: [],
  });
  await settle();
  expect(followed).toEqual([]);
  expect(chatPanes()[0]?.textContent).toContain("Map the tokens");

  if (folder === undefined) {
    expect(document.querySelector('[role="dialog"]')).toBeNull();

    return;
  }
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain(folder);
  await press('[role="dialog"] button', "Not Now");
});

test("leaving a chat while a queued message is edited keeps the edit open, and the draft without it", async () => {
  const animate = vi.spyOn(Element.prototype, "animate").mockImplementation(() => new Animation());

  mounted.push(() => animate.mockRestore());
  const queued = { id: "entry_q", delivery: "queue", text: "Then lint" };
  const run = { id: "run_a", created_at: AT, status: "running" };
  const fake = fakeServer([chat("a", "Fix it"), chat("b", "Read it")], [showing("a")], {
    "turns.watch": (params) => ({
      read_through: "1",
      chat: { id: params["chat"], title: "", held: false },
      turns: [],
      runs: params["chat"] === "chat_a" ? [run] : [],
      inbox: params["chat"] === "chat_a" ? [queued] : [],
    }),
    "inbox.edit": () => ({}),
  });
  const field = (): HTMLElement => {
    const found = chatPanes()[0]?.querySelector<HTMLElement>('[contenteditable="true"]');

    if (found === null || found === undefined) throw new Error("no composer");

    return found;
  };
  const write = (text: string): Promise<void> => {
    const [pane] = chatPanes();

    if (pane === undefined) throw new Error("no chat");

    return typeInComposer(pane, text);
  };

  await open(fake);
  await write("My next message");
  await press("button", "Edit Queued Message");
  await write("Then lint the tests");
  act(() => rowNamed("Read it").querySelector<HTMLElement>('[data-slot="row-primary"]')?.click());
  await settle();
  expect(field().textContent).toBe("");
  act(() => rowNamed("Fix it").querySelector<HTMLElement>('[data-slot="row-primary"]')?.click());
  await settle();

  expect(field().textContent).toBe("Then lint the tests");
  expect(find("button", "Cancel Editing")).toBeDefined();
  await press('[data-testid="send-button"]', "");
  expect(fake.calls.filter(({ method }) => method === "inbox.edit")).toMatchObject([
    { params: { item: "entry_q", text: "Then lint the tests" } },
  ]);
  expect(field().textContent).toBe("My next message");
});

test("deleting an idle chat names what goes with it, and its row says Deleting until it is gone", async () => {
  const done = Promise.withResolvers<object>();
  const fake = fakeServer([chat("a", "Fix it"), chat("b", "Other")], [showing("b")], {
    "chats.list": () => ({
      chats: [chat("c", "One", { parent: "chat_a" }), chat("d", "Two", { side: true })],
    }),
    "chats.delete": () => done.promise,
  });

  await open(fake);
  await openMenu(rowNamed("Fix it"));
  await press('[role="menuitem"]', "Delete Chat");
  expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
    "This deletes the chat, its 1 subagent and 1 side chat, and their history. This can't be undone.",
  );

  await press('[role="alertdialog"] button', "Delete Chat");
  expect(rowNamed("Fix it").textContent).toContain("Deleting");
  expect(rowNamed("Fix it").querySelector("button")).toBeNull();
  done.resolve({});
  await settle();
});

test("with six panes open, Open to the Side says why it is off", async () => {
  await open(
    fakeServer(
      [chat("a", "Fix it")],
      ["1", "2", "3", "4", "5", "6"].map((id) => draft(id)),
    ),
  );
  await openMenu(rowNamed("Fix it"));
  const item = find('[role="menuitem"]', "Open to the Side");

  expect(item.getAttribute("aria-disabled")).toBe("true");
  expect(item.title).toContain("6 panes are open");
});

test("empty New Chats in panes take no rows from a project's chats", async () => {
  const chats = ["1", "2", "3", "4", "5"].map((id) => chat(id, `Task ${id}`));

  for (const id of ["x", "y", "z"]) chooseDraftFolder(id, FOLDER);
  await open(fakeServer(chats, [draft("x"), draft("y"), draft("z")]));
  expect(document.querySelectorAll('[data-testid="draft-row"]')).toHaveLength(0);
  expect(document.querySelectorAll('[data-testid="chat-row"]')).toHaveLength(5);
});

test("the archived list is read again after a chat in it is renamed", async () => {
  let title = "Old name";

  preferences.sidebarView.set({ ...DEFAULT_SESSION_VIEW, archived: true });
  await open(
    fakeServer([], [draft("x")], {
      "chats.list": () => ({ chats: [chat("z", title, { archived: true })] }),
      "chats.update": () => {
        title = "New name";

        return {};
      },
    }),
  );
  await press("button", "Pin Chat: Old name");
  expect(rowNamed("New name")).toBeDefined();
});

test("Archive All Chats asks with the number, the pinned and the ones at work, and takes those not loaded", async () => {
  const every = [
    chat("a", "Fix it", { pinned: true }),
    chat("b", "Run it", { status: "running" }),
    chat("c", "Not loaded"),
  ];
  const fake = fakeServer([chat("b", "Run it")], [draft("x")], {
    "chats.list": () => ({ chats: every }),
    "chats.archive": () => ({}),
  });

  await open(fake);
  await openMenu(find('[data-list-header=""]', "nyte"));
  await press('[role="menuitem"]', "Archive All Chats");
  expect(fake.calls.some(({ method }) => method === "chats.archive")).toBe(false);
  expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
    "This archives 3 chats, 1 of them pinned. Still working, and going on when archived: “Run it”.",
  );

  await press('[role="alertdialog"] button', "Archive 3 Chats");
  expect(
    fake.calls.flatMap(({ method, params }) => (method === "chats.archive" ? [params] : [])),
  ).toEqual(every.map(({ id }) => ({ chat: id, archived: true })));
});

test("a refused layout says a race was lost, and anything else as the server said it", () => {
  const unknownParam = 'desks.change takes no param "expect"; it takes base, desk, ops';

  expect(describeRefusal("already_open", "chat a is open in the desk already")).toBe(
    "It was changed elsewhere at the same time.",
  );
  expect(describeRefusal("conflict", "pane p shows chat b now")).toBe(
    "It was changed elsewhere at the same time.",
  );
  expect(describeRefusal("invalid", unknownParam)).toBe(unknownParam);
  expect(
    describeRefusal("Couldn't reach the Nyte server.", "Couldn't reach the Nyte server."),
  ).toBe("Couldn't reach the Nyte server.");
});

test("a split that leaves a pane too narrow is off, from its button and the menu bar", async () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      private readonly heard: ResizeObserverCallback;

      constructor(heard: ResizeObserverCallback) {
        this.heard = heard;
      }

      observe(target: Element): void {
        const entry = { target, contentRect: new DOMRect(0, 0, 500, 900) };

        // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the layout reads the size alone
        this.heard([entry as unknown as ResizeObserverEntry], this);
      }

      unobserve(): void {}

      disconnect(): void {}
    },
  );
  await open(fakeServer([chat("a", "Fix it")], [showing("a")]));
  expect(find("button", "Split Right").matches(":disabled, [aria-disabled=true]")).toBe(true);

  await command("split-right");
  expect(chatPanes()).toHaveLength(1);
  await command("split-down");
  expect(chatPanes()).toHaveLength(2);
});

test("Zoom In goes on from a zoom another window took past 200%", async () => {
  const set: number[] = [];

  Object.assign(window, {
    nyteShell: {
      ...window.nyteShell,
      getZoom: () => Promise.resolve(2.5),
      setZoom: (factor: number) => {
        set.push(factor);

        return Promise.resolve();
      },
    },
  });
  await open(fakeServer([chat("a", "Fix it")], [showing("a")]));
  await command("zoom-in");
  await command("zoom-out");
  expect(set).toEqual([2.6, 2.4]);
});

test("the collapsed sidebar toggle marks unread chats, not running or archived ones", async () => {
  const fake = fakeServer(
    [chat("a", "Open"), chat("b", "Working", { status: "running" })],
    [showing("a")],
  );

  await open(fake, false);
  expect(find("button", "Show sidebar").getAttribute("aria-label")).toBe("Show sidebar");

  await fake.send([chat("a", "Open"), chat("b", "Done", { unread: true })]);
  expect(find("button", "Show sidebar").getAttribute("aria-label")).toBe(
    "Show sidebar, a chat needs you",
  );

  await fake.send([chat("a", "Open"), chat("b", "Archived", { unread: true, archived: true })]);
  expect(find("button", "Show sidebar").getAttribute("aria-label")).toBe("Show sidebar");
});
