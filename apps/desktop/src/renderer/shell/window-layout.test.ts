import type { Connection } from "@nyte-ai/sdk/connect";
import { expect, test } from "vitest";
import type { Desk, DeskTab } from "../layout/desk.ts";
import { parseStrip } from "./stored-tabs.ts";
import { createDeskStore } from "./desk-store.ts";
import type { DeskStore } from "./desk-store.ts";
import { focusedPane, listPanes } from "../layout/tree.ts";
import {
  claimMainDesk,
  createWindowLayout,
  MAIN_DESK,
  takeOpeningChat,
  windowDesk,
  windowUrl,
} from "./window-layout.ts";
import type { WindowLayoutSnapshot, WindowLayoutStore } from "./window-layout.ts";

interface FakeServer {
  readonly connection: Connection;
  readonly calls: { method: string; params: unknown }[];
  readonly push: (desks: readonly Desk[]) => void;
  readonly aborted: () => boolean;
}

function fakeServer(): FakeServer {
  const calls: { method: string; params: unknown }[] = [];
  const waiting: ((value: { desks: readonly Desk[] }) => void)[] = [];
  const queue: { desks: readonly Desk[] }[] = [];
  let aborted = false;

  const stub = {
    watch: (_method: string, _params: unknown, call?: { signal?: AbortSignal }) => ({
      [Symbol.asyncIterator]: () => ({
        next: () => {
          const ready = queue.shift();

          if (ready !== undefined) return Promise.resolve({ value: ready, done: false });

          return new Promise((resolve) => {
            waiting.push((value) => resolve({ value, done: false }));
            call?.signal?.addEventListener("abort", () => {
              aborted = true;
              resolve({ value: undefined, done: true });
            });
          });
        },
      }),
    }),
    call: (method: string, params: unknown) => {
      calls.push({ method, params });

      return new Promise(() => undefined);
    },
  };

  return {
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- The window only watches desks.watch and calls desks.*.
    connection: stub as unknown as Connection,
    calls,
    push: (desks) => {
      const next = waiting.shift();

      if (next === undefined) queue.push({ desks });
      else next({ desks });
    },
    aborted: () => aborted,
  };
}

const settle = async (): Promise<void> => {
  for (let index = 0; index < 5; index += 1) await Promise.resolve();
};

function chatTab(id: string, chat: string): DeskTab {
  return {
    id,
    preview: false,
    layout: { root: { kind: "pane", id: `pane-${id}`, content: { kind: "chat", chat } } },
  };
}

function desk(revision: number, tabs: readonly DeskTab[]): Desk {
  return { id: "desk_main", label: "Main", revision, tabs, benches: [] };
}

function counter(): () => string {
  let next = 0;

  return () => `n${String((next += 1))}`;
}

function open(
  server: FakeServer,
  extra: Partial<Parameters<typeof createWindowLayout>[0]> = {},
): { readonly store: WindowLayoutStore; readonly stop: () => void } {
  const store = createWindowLayout({
    openDesk: () =>
      createDeskStore({
        connection: server.connection,
        desk: "desk_main",
        label: "Main",
        createId: counter(),
      }),
    createId: counter(),
    ...extra,
  });
  const stop = store.subscribe(() => undefined);

  return { store, stop };
}

function ready(snapshot: WindowLayoutSnapshot) {
  if (snapshot.status !== "ready") throw new Error("The desk isn't ready");

  return snapshot.shown;
}

const shownPanes = (snapshot: WindowLayoutSnapshot) =>
  listPanes(ready(snapshot).layout.root).map((pane) => pane.content);

const changes = (server: FakeServer) =>
  server.calls.filter((call) => call.method === "desks.change");

test("until the desk's first snapshot the window shows no panes at all", async () => {
  const server = fakeServer();
  const { store, stop } = open(server);

  expect(store.getSnapshot()).toEqual({ status: "loading" });
  store.dispatch({ kind: "split", edge: "end" });
  expect(server.calls).toEqual([]);

  server.push([desk(1, [chatTab("a", "chat_a")])]);
  await settle();

  expect(ready(store.getSnapshot()).tabId).toBe("a");
  stop();
});

test("an action shows at once and goes to the server as one batch; focus never leaves the device", async () => {
  const server = fakeServer();
  const { store, stop } = open(server);

  server.push([desk(1, [chatTab("a", "chat_a")])]);
  await settle();
  store.dispatch({ kind: "split", edge: "end" });

  expect(shownPanes(store.getSnapshot())).toHaveLength(2);
  await settle();
  expect(changes(server)).toHaveLength(1);
  expect(changes(server)[0]?.params).toMatchObject({
    desk: "desk_main",
    base: 1,
    ops: [{ kind: "pane.open", layout: { tab: "a" } }],
  });

  store.dispatch({ kind: "pane", action: { kind: "focus", pane: "pane-a" } });
  await settle();

  expect(focusedPane(ready(store.getSnapshot()).layout).id).toBe("pane-a");
  expect(changes(server)).toHaveLength(1);
  stop();
});

test("a server echo of the same layout renders no pane again", async () => {
  const server = fakeServer();
  const { store, stop } = open(server);

  server.push([desk(1, [chatTab("a", "chat_a")])]);
  await settle();
  const before = ready(store.getSnapshot());

  server.push([desk(2, [chatTab("a", "chat_a")])]);
  await settle();

  expect(ready(store.getSnapshot())).toBe(before);
  stop();
});

test("a desk emptied elsewhere gets one New Chat back", async () => {
  const server = fakeServer();
  const { store, stop } = open(server);

  server.push([desk(4, [])]);
  await settle();

  expect(changes(server)).toHaveLength(1);
  expect(changes(server)[0]?.params).toMatchObject({
    ops: [{ kind: "tab.open", new_tab: { id: "tab-desk_main-4" } }],
  });
  expect(shownPanes(store.getSnapshot())).toEqual([{ kind: "draft", draft: "draft-desk_main-4" }]);
  stop();
});

test("a desk an older version left with several tabs folds to its first in one batch, once", async () => {
  const server = fakeServer();
  const { store, stop } = open(server);
  const tabs = [chatTab("a", "chat_a"), chatTab("b", "chat_b"), chatTab("c", "chat_c")];

  server.push([desk(1, tabs)]);
  await settle();

  expect(changes(server)).toHaveLength(1);
  expect(changes(server)[0]?.params).toMatchObject({
    ops: [
      { kind: "tab.close", tab: "b" },
      { kind: "tab.close", tab: "c" },
    ],
  });
  expect(ready(store.getSnapshot()).tabId).toBe("a");
  expect(shownPanes(store.getSnapshot())).toEqual([{ kind: "chat", chat: "chat_a" }]);
  stop();
});

test("the strip kept before desks comes in once, as the one layout, and the key is let go", async () => {
  const server = fakeServer();
  let forgotten = 0;
  const strip = parseStrip({
    version: 1,
    tabs: [
      { id: "other", place: { kind: "chat", chatId: "chat_other" }, preview: false },
      { id: "old", place: { kind: "chat", chatId: "chat_old" }, preview: false },
    ],
    activeTabId: "old",
    recent: [],
    closed: [],
  });

  if (strip === undefined) throw new Error("The strip doesn't read");
  const { store, stop } = open(server, {
    imported: { strip, forget: () => (forgotten += 1) },
  });

  server.push([
    desk(1, [
      {
        id: "first",
        preview: false,
        layout: { root: { kind: "pane", id: "first", content: { kind: "draft", draft: "first" } } },
      },
    ]),
  ]);
  await settle();

  expect(forgotten).toBe(1);
  expect(changes(server)).toHaveLength(1);
  expect(changes(server)[0]?.params).toMatchObject({
    ops: [{ kind: "tab.open" }, { kind: "tab.close", tab: "first" }],
  });
  expect(shownPanes(store.getSnapshot())).toEqual([{ kind: "chat", chat: "chat_old" }]);
  stop();
});

test("the workbench joins the desk while the window watches it, and both let go together", async () => {
  const server = fakeServer();
  const joined: DeskStore[] = [];
  let left = 0;
  const { stop } = open(server, {
    connect: (store) => {
      joined.push(store);

      return () => {
        left += 1;
      };
    },
  });

  expect(joined).toHaveLength(1);
  stop();
  await settle();

  expect(left).toBe(1);
  expect(server.aborted()).toBe(true);
});

test("the main window opens the shared desk; any other window keeps its own across reloads", () => {
  const items = new Map<string, string>();
  const area = {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
  };

  expect(windowDesk(true, area, () => "x")).toEqual(MAIN_DESK);

  const first = windowDesk(false, area, () => "one");

  expect(first).toEqual({ id: "desk_one", label: "Window" });
  expect(windowDesk(false, area, () => "two")).toEqual(first);
});

function memory() {
  const items = new Map<string, string>();

  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
}

test("the first window takes the shared desk, a second one beside it doesn't, and a reload keeps it", () => {
  const local = memory();
  const first = memory();
  const second = memory();

  expect(claimMainDesk({ local, session: first, window: "a", now: 1000 })).toBe(true);
  expect(claimMainDesk({ local, session: second, window: "b", now: 2000 })).toBe(false);
  expect(claimMainDesk({ local, session: first, window: "a2", now: 3000 })).toBe(true);
});

test("a holder that stopped renewing frees the shared desk for the next window", () => {
  const local = memory();

  claimMainDesk({ local, session: memory(), window: "a", now: 1000 });

  expect(claimMainDesk({ local, session: memory(), window: "b", now: 60_000 })).toBe(true);
});

test("a window opened for a chat shows it in its one pane, once", async () => {
  const server = fakeServer();
  const { store, stop } = open(server, { opening: "chat_moved" });

  server.push([desk(1, [])]);
  await settle();

  expect(shownPanes(store.getSnapshot())).toEqual([{ kind: "chat", chat: "chat_moved" }]);

  const sent = changes(server).length;

  server.push([desk(2, [chatTab("a", "chat_a")])]);
  await settle();

  expect(changes(server)).toHaveLength(sent);
  stop();
});

test("a new window's address names the chat it opens, and the window takes it off once read", () => {
  const href = "file:///app/index.html?ws=4100#/x";
  const moved = windowUrl(href, "chat_1");

  expect(moved).toBe("file:///app/index.html?ws=4100&open-chat=chat_1");
  expect(windowUrl(moved, undefined)).toBe("file:///app/index.html?ws=4100");

  const replaced: string[] = [];
  const history = {
    state: null,
    replaceState: (_state: unknown, _title: string, url?: string | URL | null) => {
      replaced.push(String(url));
    },
  };

  expect(takeOpeningChat({ href: moved }, history)).toBe("chat_1");
  expect(replaced).toEqual(["file:///app/index.html?ws=4100"]);
  expect(takeOpeningChat({ href: "file:///app/index.html" }, history)).toBeUndefined();
  expect(replaced).toHaveLength(1);
});
