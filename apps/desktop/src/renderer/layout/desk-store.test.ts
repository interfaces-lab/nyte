import type { Connection } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";
import { expect, test } from "vitest";
import { applyDeskOps } from "./desk.ts";
import type { Desk, DeskOp } from "./desk.ts";
import { createDeskStore } from "./desk-store.ts";
import { readDesk } from "./desk-wire.ts";

interface FakeServer {
  readonly connection: Connection;
  readonly calls: { method: string; params: unknown }[];
  readonly push: (desks: readonly Desk[]) => void;
  readonly answer: (result: unknown) => void;
  readonly refuse: (cause: Error | string) => void;
}

function fakeServer(expects = true): FakeServer {
  const calls: { method: string; params: unknown }[] = [];
  const waiting: ((value: { desks: readonly Desk[] }) => void)[] = [];
  const queue: { desks: readonly Desk[] }[] = [];
  const replies: { resolve: (value: unknown) => void; reject: (cause: Error) => void }[] = [];

  const stub = {
    supports: (method: string, param?: string) =>
      expects || method !== "desks.change" || param !== "expect",
    watch: (_method: string, _params: unknown, call?: { signal?: AbortSignal }) => ({
      [Symbol.asyncIterator]: () => ({
        next: () => {
          const ready = queue.shift();

          if (ready !== undefined) return Promise.resolve({ value: ready, done: false });

          return new Promise((resolve) => {
            waiting.push((value) => resolve({ value, done: false }));
            call?.signal?.addEventListener("abort", () =>
              resolve({ value: undefined, done: true }),
            );
          });
        },
      }),
    }),
    call: (method: string, params: unknown) => {
      calls.push({ method, params });

      return new Promise((resolve, reject) => replies.push({ resolve, reject }));
    },
  };

  return {
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- The store only watches desks.watch and calls desks.*.
    connection: stub as unknown as Connection,
    calls,
    push: (desks) => {
      const next = waiting.shift();

      if (next === undefined) queue.push({ desks });
      else next({ desks });
    },
    answer: (result) => replies.shift()?.resolve(result),
    refuse: (cause) =>
      replies.shift()?.reject(typeof cause === "string" ? new Error(cause) : cause),
  };
}

const settle = async (): Promise<void> => {
  for (let index = 0; index < 5; index += 1) await Promise.resolve();
};

function desk(revision: number, chats: readonly string[]): Desk {
  return {
    id: "main",
    label: "Main",
    revision,
    tabs: chats.map((chat) => ({
      id: `tab-${chat}`,
      preview: false,
      layout: { root: { kind: "pane", id: `pane-${chat}`, content: { kind: "chat", chat } } },
    })),
    benches: [],
  };
}

const openTab = (chat: string): DeskOp => ({
  kind: "tab.open",
  new_tab: {
    id: `tab-${chat}`,
    preview: false,
    layout: { root: { kind: "pane", id: `pane-${chat}`, content: { kind: "chat", chat } } },
  },
});

function shownChats(
  snapshot: ReturnType<ReturnType<typeof createDeskStore>["getSnapshot"]>,
): string[] {
  return snapshot.status === "ready" ? snapshot.desk.tabs.map((tab) => tab.id) : [];
}

test("a window that finds no desk creates it once, under its own ID", async () => {
  const server = fakeServer();
  const store = openStore(server);

  server.push([]);
  await settle();
  server.push([]);
  await settle();

  expect(server.calls.filter((call) => call.method === "desks.create")).toHaveLength(1);
  store.close();
});

test("an edit shows at once, stays on top of another machine's change, and settles when the server holds it", async () => {
  const server = fakeServer();
  const store = openStore(server);

  server.push([desk(1, ["a"])]);
  await settle();
  expect(store.change([openTab("b")])).toBe(true);
  expect(shownChats(store.getSnapshot())).toEqual(["tab-a", "tab-b"]);

  server.push([desk(2, ["a", "c"])]);
  await settle();
  expect(shownChats(store.getSnapshot())).toEqual(["tab-a", "tab-c", "tab-b"]);

  await settle();
  server.answer({ revision: 3 });
  await settle();
  server.push([{ ...desk(3, ["a", "c", "b"]) }]);
  await settle();
  const snapshot = store.getSnapshot();

  expect(shownChats(snapshot)).toEqual(["tab-a", "tab-c", "tab-b"]);
  expect(snapshot.status === "ready" && snapshot.pending).toBe(0);
  store.close();
});

test("a batch the desk refuses is never sent, and one the server refuses drops from the view, reported by its code", async () => {
  const server = fakeServer();
  const refused: string[] = [];
  const store = openStore(server, refused);

  server.push([desk(1, ["a"])]);
  await settle();
  expect(store.change([openTab("a")])).toBe(false);
  expect(server.calls).toHaveLength(0);

  store.change([openTab("b")]);
  await settle();
  server.refuse(new ServerError("already_open", "op 0, tab.open: chat b is open"));
  await settle();

  expect(shownChats(store.getSnapshot())).toEqual(["tab-a"]);
  expect(refused).toEqual(["already_open"]);
  store.close();
});

function viewDesk(revision: number): Desk {
  const draft = (id: string) =>
    ({ kind: "pane", id, content: { kind: "draft", draft: id } }) as const;

  return {
    id: "main",
    label: "Main",
    revision,
    tabs: [
      {
        id: "tab",
        preview: false,
        layout: {
          root: {
            kind: "split",
            id: "split",
            direction: "row",
            children: [
              { node: draft("left"), size: 1 },
              { node: draft("right"), size: 1 },
            ],
          },
        },
      },
    ],
    benches: [
      {
        folder: "/work",
        tabs: [
          { id: "one", kind: "file", slot: "one", state: { path: "/work/a" } },
          { id: "two", kind: "file", slot: "two", state: { path: "/work/b" } },
        ],
        layout: {
          root: {
            kind: "stack",
            id: "stack",
            panes: [
              { kind: "pane", id: "pane-one", content: "one" },
              { kind: "pane", id: "pane-two", content: "two" },
            ],
            active: "pane-one",
          },
        },
      },
    ],
  };
}

function viewFlags(snapshot: ReturnType<ReturnType<typeof createDeskStore>["getSnapshot"]>) {
  if (snapshot.status !== "ready") return undefined;
  const [tab] = snapshot.desk.tabs;
  const [bench] = snapshot.desk.benches;
  const root = tab?.layout.root;
  const stack = bench?.layout?.root;

  return {
    zoom: tab?.layout.zoom,
    collapsed: root?.kind === "split" ? root.children.map((child) => child.collapsed) : [],
    active: stack?.kind === "stack" ? stack.active : undefined,
    path: bench?.tabs.find((entry) => entry.id === "two")?.state?.["path"],
  };
}

const TOGGLES: readonly { readonly name: string; readonly op: DeskOp; readonly shows: object }[] = [
  {
    name: "zoom",
    op: { kind: "pane.zoom", layout: { tab: "tab" }, pane: "left" },
    shows: { zoom: "left" },
  },
  {
    name: "collapse",
    op: { kind: "pane.collapse", layout: { tab: "tab" }, node: "right", collapsed: true },
    shows: { collapsed: [undefined, true] },
  },
  {
    name: "stack activate",
    op: { kind: "pane.activate", layout: { bench: "/work" }, pane: "pane-two" },
    shows: { active: "pane-two" },
  },
  {
    name: "bench tab state",
    op: { kind: "bench.set", folder: "/work", tab: "two", patch: { state: { path: "/work/c" } } },
    shows: { path: "/work/c" },
  },
];

test.each(TOGGLES)(
  "a $name toggle paints before the server answers, holds through the echo of its own write, and yields to a later write from another machine once answered",
  async ({ op, shows }) => {
    const server = fakeServer();
    const store = openStore(server);

    server.push([viewDesk(1)]);
    await settle();
    expect(store.change([op])).toBe(true);
    expect(viewFlags(store.getSnapshot())).toMatchObject(shows);

    await settle();
    expect(server.calls.at(-1)?.method).toBe("desks.change");
    const applied = applyDeskOps(viewDesk(2), [op]);

    if (applied.kind === "error") throw new Error(applied.code);
    server.push([{ ...applied.desk, revision: 3 }]);
    await settle();
    expect(viewFlags(store.getSnapshot())).toMatchObject(shows);

    server.push([viewDesk(4)]);
    await settle();
    expect(viewFlags(store.getSnapshot())).toMatchObject(shows);

    server.answer({ revision: 3 });
    await settle();
    const snapshot = store.getSnapshot();

    expect(snapshot.status === "ready" && snapshot.pending).toBe(0);
    expect(viewFlags(snapshot)).not.toMatchObject(shows);
    store.close();
  },
);

const TOO_OLD = new ServerError("unsupported", "This needs a newer Nyte server.");

const showChat = (pane: string, chat: string): DeskOp => ({
  kind: "pane.replace",
  layout: { tab: "tab-a" },
  pane,
  content: { kind: "chat", chat },
});

function openStore(server: FakeServer, refused: string[] = []) {
  let ids = 0;

  return createDeskStore({
    connection: server.connection,
    desk: "main",
    label: "Main",
    createId: () => `id-${String((ids += 1))}`,
    onRefused: (code) => refused.push(code),
  });
}

function paneChats(snapshot: ReturnType<ReturnType<typeof createDeskStore>["getSnapshot"]>) {
  return snapshot.status === "ready"
    ? snapshot.desk.tabs.map(({ layout }) => layout.root.kind === "pane" && layout.root.content)
    : undefined;
}

test("a pane.replace names the content the window saw, on top of its own pending edits, so a change made elsewhere is refused and not lost", async () => {
  const server = fakeServer();
  const refused: string[] = [];
  const store = openStore(server, refused);

  server.push([desk(1, ["a"])]);
  await settle();
  store.change([showChat("pane-a", "b")]);
  store.change([showChat("pane-a", "c")]);
  await settle();
  expect(server.calls[0]?.params).toMatchObject({
    base: 1,
    expect: [{ layout: { tab: "tab-a" }, pane: "pane-a", content: { kind: "chat", chat: "a" } }],
  });
  server.answer({ revision: 2 });
  await settle();
  expect(server.calls[1]?.params).toMatchObject({
    expect: [{ layout: { tab: "tab-a" }, pane: "pane-a", content: { kind: "chat", chat: "b" } }],
  });
  server.refuse(new ServerError("conflict", "pane pane-a shows chat d now, not chat b"));
  await settle();

  expect(paneChats(store.getSnapshot())).toEqual([{ kind: "chat", chat: "b" }]);
  expect(refused).toEqual(["conflict"]);
  store.close();
});

test("a refused change hands over the server's code and what it said", async () => {
  const server = fakeServer();
  const refused: string[][] = [];
  let ids = 0;
  const store = createDeskStore({
    connection: server.connection,
    desk: "main",
    label: "Main",
    createId: () => `id-${String((ids += 1))}`,
    onRefused: (code, message) => refused.push([code, message]),
  });

  server.push([desk(1, ["a"])]);
  await settle();
  store.change([showChat("pane-a", "b")]);
  await settle();
  server.refuse(new ServerError("invalid", 'desks.change takes no param "expect"'));
  await settle();

  expect(refused).toEqual([["invalid", 'desks.change takes no param "expect"']]);
  store.close();
});

test("a server without expect gets pane.replace without it", async () => {
  const server = fakeServer(false);
  const store = openStore(server);

  server.push([desk(1, ["a"])]);
  await settle();
  store.change([showChat("pane-a", "b")]);
  await settle();

  expect(server.calls[0]?.params).not.toHaveProperty("expect");
  store.close();
});

test("a server too old for layout changes keeps them in the window, and gets them once it restarts", async () => {
  const server = fakeServer();
  const refused: string[] = [];
  const store = openStore(server, refused);
  const terminal = { id: "term", kind: "terminal", refs: { terminal: "term_1" } };

  server.push([desk(1, ["a"])]);
  await settle();
  expect(store.change([showChat("pane-a", "b")])).toBe(true);
  await settle();
  server.refuse(TOO_OLD);
  await settle();
  expect(store.change([showChat("pane-a", "c")])).toBe(true);
  expect(store.change([{ kind: "bench.add", folder: "/work", bench_tab: terminal }])).toBe(true);
  await store.flushed();
  expect(paneChats(store.getSnapshot())).toEqual([{ kind: "chat", chat: "c" }]);
  expect(server.calls).toHaveLength(1);

  server.push([desk(1, ["a"])]);
  await settle();
  expect(server.calls).toHaveLength(2);
  expect(server.calls[1]?.params).toMatchObject({
    ops: [
      { kind: "tab.close", tab: "tab-a" },
      { kind: "tab.open", new_tab: { id: "tab-a" } },
      { kind: "bench.add", bench_tab: terminal },
    ],
  });
  server.answer({ revision: 2 });
  await settle();
  expect(paneChats(store.getSnapshot())).toEqual([{ kind: "chat", chat: "c" }]);
  expect(refused).toEqual([]);
  store.close();
});

test("a chat archived on a server too old for layout changes leaves the window on the chat it moved to", async () => {
  const server = fakeServer();
  const store = openStore(server);

  server.push([desk(1, ["a"])]);
  await settle();
  store.change([showChat("pane-a", "b")]);
  await settle();
  server.refuse(TOO_OLD);
  await settle();

  server.push([desk(2, [])]);
  await settle();
  server.refuse(TOO_OLD);
  await settle();
  expect(paneChats(store.getSnapshot())).toEqual([{ kind: "chat", chat: "b" }]);
  store.close();
});

test("a new window opens on a draft when the server is too old to make its desk, and keeps its layout after", async () => {
  const server = fakeServer();
  const refused: string[] = [];
  const store = openStore(server, refused);

  server.push([]);
  await settle();
  server.refuse(TOO_OLD);
  await settle();
  expect(paneChats(store.getSnapshot())).toMatchObject([{ kind: "draft" }]);
  expect(store.change([openTab("b")])).toBe(true);
  expect(refused).toEqual([]);

  server.push([]);
  await settle();
  expect(server.calls.map(({ method }) => method)).toEqual(["desks.create", "desks.create"]);
  server.push([desk(1, ["new"])]);
  await settle();
  expect(shownChats(store.getSnapshot())).toContain("tab-b");
  expect(server.calls.at(-1)?.method).toBe("desks.change");
  store.close();
});

test("workbench tabs from a server before API revision 3 read as the server's own migration writes them", () => {
  const old = [
    { id: "x1", kind: "terminal", terminal: "term_1", owner: "job" },
    { id: "x2", kind: "changes", scope: { kind: "commit", oid: "abc", base: "def" } },
    { id: "x3", kind: "editor" },
    { id: "x4", kind: "file", path: "/work/a.go", preview: true },
    { id: "x7", kind: "browser", url: "http://a", surface: "s1" },
    { id: "x8", kind: "side" },
    { id: "x9", kind: "canvas", chat: "chat_1", canvas: "canvas_1", version: 3 },
  ];
  const { benches } = readDesk({
    id: "main",
    label: "Main",
    revision: 1,
    tabs: [],
    benches: [{ folder: "/work", tabs: old }],
  });

  expect(benches[0]?.tabs).toEqual([
    { id: "x1", kind: "terminal", refs: { terminal: "term_1" }, state: { owner: "job" } },
    { id: "x2", kind: "changes", state: { scope: { kind: "commit", oid: "abc", base: "def" } } },
    { id: "x3", kind: "editor", slot: "editor" },
    { id: "x4", kind: "file", slot: "editor", state: { path: "/work/a.go", preview: true } },
    { id: "x7", kind: "browser", state: { url: "http://a", surface: "s1" } },
    { id: "x8", kind: "side" },
    {
      id: "x9",
      kind: "canvas",
      refs: { chat: "chat_1" },
      state: { canvas: "canvas_1", version: 3 },
    },
  ]);
});
