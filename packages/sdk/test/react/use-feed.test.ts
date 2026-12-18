// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "../../src/connect/index.ts";
import { cell } from "../../src/connect/live.ts";
import type { ChatsListChange } from "../../src/server/client.ts";
import type { Document } from "happy-dom";
import { Activity, act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  subscribeSnapshot,
  useActivityFeed,
  useCatalogFeed,
  useChatsFeed,
  useConnectionState,
  useGitFeed,
  useModelsFeed,
  useSnapshotFeed,
  useTerminalsFeed,
  useTurnsFeed,
  useWorkFeed,
  useWorkspacesFeed,
  warmTurnsFeed,
} from "../../src/react/use-feed.ts";
import type { FeedState } from "../../src/react/use-feed.ts";

declare const document: Document;
declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

interface ControlledStream<T> {
  readonly push: (value: T) => void;
  readonly fail: (error: Error) => void;
  readonly finish: () => void;
  readonly ended: Promise<void>;
  readonly aborted: () => boolean;
  readonly iterable: AsyncIterable<T>;
}

function createControlledStream<T>(signal?: AbortSignal): ControlledStream<T> {
  const queue: T[] = [];
  let waiting:
    | { readonly resolve: (r: IteratorResult<T>) => void; readonly reject: (e: unknown) => void }
    | undefined;
  let failure: Error | undefined;
  let finished = false;
  let aborted = signal?.aborted === true;
  const ended = Promise.withResolvers<void>();

  signal?.addEventListener("abort", () => {
    aborted = true;
    waiting?.resolve({ value: undefined, done: true });
    waiting = undefined;
  });

  const iterable: AsyncIterable<T> = {
    [Symbol.asyncIterator]() {
      return {
        next(): Promise<IteratorResult<T>> {
          if (aborted) return Promise.resolve({ value: undefined, done: true });
          if (failure !== undefined) return Promise.reject(failure);
          if (queue.length > 0) {
            const next = queue.shift();
            if (next !== undefined) return Promise.resolve({ value: next, done: false });
          }
          if (finished) return Promise.resolve({ value: undefined, done: true });
          return new Promise<IteratorResult<T>>((resolve, reject) => {
            waiting = { resolve, reject };
          });
        },
        return(): Promise<IteratorResult<T>> {
          aborted = true;
          waiting = undefined;
          return Promise.resolve({ value: undefined, done: true });
        },
      };
    },
  };

  return {
    push(value) {
      if (waiting !== undefined) {
        const target = waiting;
        waiting = undefined;
        target.resolve({ value, done: false });
      } else {
        queue.push(value);
      }
    },
    fail(error) {
      failure = error;
      ended.resolve();
      if (waiting !== undefined) {
        const target = waiting;
        waiting = undefined;
        target.reject(error);
      }
    },
    finish() {
      finished = true;
      ended.resolve();
      if (waiting !== undefined) {
        const target = waiting;
        waiting = undefined;
        target.resolve({ value: undefined, done: true });
      }
    },
    ended: ended.promise,
    aborted: () => aborted,
    iterable,
  };
}

function createStubConnection(): Connection {
  const stub = {
    state: {
      get: () => ({ kind: "open" as const }),
      subscribe: () => () => undefined,
    },
    call: async () => ({}),
    watch: () => createControlledStream<unknown>().iterable,
    close: () => undefined,
  };
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for SSR hook render checks.
  return stub as unknown as Connection;
}

async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe("subscribeSnapshot", () => {
  it("replaces snapshots without merging and aborts on cleanup", async () => {
    const updates: FeedState<ChatsListChange>[] = [];
    let stream: ControlledStream<ChatsListChange> | undefined;

    const stop = subscribeSnapshot<ChatsListChange>(
      (signal) => {
        stream = createControlledStream<ChatsListChange>(signal);
        return stream.iterable;
      },
      (state) => updates.push(state),
    );

    stream?.push({
      chats: [
        {
          id: "c1",
          title: "First",
          created_at: "2026-12-11T10:00:00Z",
          updated_at: "2026-12-11T10:00:00Z",
          sequence: "1",
        },
      ],
    });
    await flush();

    stream?.push({
      chats: [
        {
          id: "c2",
          title: "Second",
          created_at: "2026-12-11T11:00:00Z",
          updated_at: "2026-12-11T11:00:00Z",
          sequence: "2",
        },
      ],
    });
    await flush();

    expect(updates).toHaveLength(2);
    const second = updates[1];
    expect(second?.status).toBe("ready");
    if (second?.status === "ready") {
      expect(second.data.chats.map((c) => c.id)).toEqual(["c2"]);
    }

    stop();
    expect(stream?.aborted()).toBe(true);
  });

  it("emits error state on stream failure", async () => {
    const updates: FeedState<string>[] = [];
    let stream: ControlledStream<string> | undefined;

    const stop = subscribeSnapshot<string>(
      (signal) => {
        stream = createControlledStream<string>(signal);
        return stream.iterable;
      },
      (state) => updates.push(state),
    );

    stream?.fail(new Error("socket closed"));
    await flush();

    expect(updates).toEqual([{ status: "error", message: "socket closed" }]);
    stop();
  });
});

function turnsRig() {
  const state = cell<object>({ kind: "open" });
  const opened = new Map<string, Record<string, unknown>>();
  const asked: Record<string, unknown>[] = [];
  const streams = new Map<string, ControlledStream<object>>();
  const stub = {
    state,
    call: async () => ({}),
    watch: (method: string, params: Record<string, unknown>, opts?: { signal?: AbortSignal }) => {
      const stream = createControlledStream<object>(opts?.signal);
      const chat = typeof params["chat"] === "string" ? params["chat"] : "";
      if (method === "turns.watch") {
        asked.push(params);
        opened.set(chat, params);
        streams.set(chat, stream);
        const forget = (): void => {
          if (streams.get(chat) === stream) opened.delete(chat);
        };
        opts?.signal?.addEventListener("abort", forget, { once: true });
        stream.ended.then(forget, forget);
      }
      return stream.iterable;
    },
    close: () => state.set({ kind: "closed" }),
  };
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for shared feed lifecycle tests.
  const connection = stub as unknown as Connection;
  const frames: string[] = [];

  function Screen({ chatId }: { readonly chatId: string }) {
    const turns = useTurnsFeed(connection, chatId);
    useCatalogFeed(connection, "/repo");
    frames.push(
      turns.status === "ready"
        ? `${turns.data.chat.id}@${turns.data.sequence ?? ""}`
        : `${chatId} ${turns.status}`,
    );
    return null;
  }

  const root = createRoot(document.createElement("div"));
  const snapshot = (chatId: string, sequence: string, status = "completed") => ({
    chat: { id: chatId },
    sequence,
    runs: [{ id: `run_${chatId}`, status }],
    turns: [],
  });
  const show = async (chatId: string): Promise<void> => {
    await act(async () => root.render(createElement(Screen, { key: chatId, chatId })));
  };
  const push = async (chatId: string, sequence: string, status?: string): Promise<void> => {
    await act(async () => streams.get(chatId)?.push(snapshot(chatId, sequence, status)));
  };

  return {
    frames,
    asked,
    streams,
    show,
    push,
    open: () => Object.fromEntries([...opened].toSorted(([a], [b]) => a.localeCompare(b))),
    visit: async (chatId: string, sequence: string, status?: string): Promise<void> => {
      await show(chatId);
      await push(chatId, sequence, status);
    },
    end: async (): Promise<void> => {
      await act(async () => root.unmount());
      connection.close();
    },
  };
}

function mount(element: ReturnType<typeof createElement>): () => void {
  const root = createRoot(document.createElement("div"));
  act(() => root.render(element));
  return () => act(() => root.unmount());
}

describe("renders", () => {
  it("an identical snapshot sent again, as after a reconnect, doesn't render the data again", async () => {
    let stream: ControlledStream<{ readonly title: string }> | undefined;
    const shown: unknown[] = [];

    function Consumer() {
      const feed = useSnapshotFeed(
        "title",
        (signal) => {
          stream = createControlledStream(signal);
          return stream.iterable;
        },
        [],
      );
      if (feed.status === "ready") shown.push(feed.data);
      return null;
    }

    const unmount = mount(createElement(Consumer));
    await act(async () => stream?.push({ title: "First" }));
    await act(async () => stream?.push({ title: "First" }));
    expect(shown).toEqual([{ title: "First" }]);

    await act(async () => stream?.push({ title: "Second" }));
    expect(shown).toEqual([{ title: "First" }, { title: "Second" }]);
    unmount();
  });

  it("a selected connection state renders only when the selection changes", () => {
    const state = cell<object>({ kind: "open" });
    const away = (reason: string): object => ({ kind: "away", reason, since: 0, unstable: false });
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Only `state` is read by the hook.
    const connection = { state } as unknown as Connection;
    const seen: boolean[] = [];

    function Banner() {
      seen.push(useConnectionState(connection, (s) => s.kind === "open"));
      return null;
    }

    const unmount = mount(createElement(Banner));
    act(() => state.set(away("first")));
    act(() => state.set(away("second")));
    act(() => state.set(away("third")));
    expect(seen).toEqual([true, false]);
    unmount();
  });
});

describe("feed hooks initial states", () => {
  it("returns idle when optional keys are absent and loading when active", () => {
    const connection = createStubConnection();
    const observed: Record<string, string> = {};

    function Probe() {
      observed["conn"] = useConnectionState(connection).kind;
      observed["chats"] = useChatsFeed(connection).status;
      observed["turnsIdle"] = useTurnsFeed(connection, undefined).status;
      observed["turnsLoading"] = useTurnsFeed(connection, "c1").status;
      observed["workIdle"] = useWorkFeed(connection, "c1", undefined).status;
      observed["workLoading"] = useWorkFeed(connection, "c1", "t1").status;
      observed["activity"] = useActivityFeed(connection).status;
      observed["models"] = useModelsFeed(connection).status;
      observed["catalogIdle"] = useCatalogFeed(connection, undefined).status;
      observed["catalogLoading"] = useCatalogFeed(connection, "/repo").status;
      observed["workspaces"] = useWorkspacesFeed(connection).status;
      observed["gitIdle"] = useGitFeed(connection, undefined).status;
      observed["gitLoading"] = useGitFeed(connection, "/repo").status;
      return null;
    }

    renderToStaticMarkup(createElement(Probe));
    expect(observed).toEqual({
      conn: "open",
      chats: "loading",
      turnsIdle: "idle",
      turnsLoading: "loading",
      workIdle: "idle",
      workLoading: "loading",
      activity: "loading",
      models: "loading",
      catalogIdle: "idle",
      catalogLoading: "loading",
      workspaces: "loading",
      gitIdle: "idle",
      gitLoading: "loading",
    });
  });
});

describe("shared feed registry", () => {
  it("a chat left keeps only a watch after its sequence, which the server holds nothing for, and a revisit reads nothing new", async () => {
    const rig = turnsRig();
    for (let index = 0; index < 5; index += 1) {
      await rig.visit(`chat_${String(index)}`, `${String(index)}0`);
    }

    expect(rig.open()).toEqual({
      chat_0: { chat: "chat_0", after: "00" },
      chat_1: { chat: "chat_1", after: "10" },
      chat_2: { chat: "chat_2", after: "20" },
      chat_3: { chat: "chat_3", after: "30" },
      chat_4: { chat: "chat_4" },
    });

    rig.frames.length = 0;
    rig.asked.length = 0;
    await rig.show("chat_1");
    expect(rig.frames[0]).toBe("chat_1@10");
    expect(rig.asked.filter((params) => params["chat"] === "chat_1")).toEqual([]);

    await rig.push("chat_1", "11");
    expect(rig.frames.at(-1)).toBe("chat_1@11");
    await rig.end();
  });

  it("a chat that moves while left opens at what the server last sent, and waits after that again", async () => {
    const rig = turnsRig();
    await rig.visit("chat_a", "1");
    await rig.visit("chat_b", "1");
    await rig.push("chat_a", "2");

    expect(rig.open()["chat_a"]).toEqual({ chat: "chat_a", after: "2" });
    rig.frames.length = 0;
    rig.asked.length = 0;
    await rig.show("chat_a");
    expect(rig.frames[0]).toBe("chat_a@2");
    expect(rig.asked.filter((params) => params["chat"] === "chat_a")).toEqual([]);
    await rig.end();
  });

  it("a chat that is deleted, ends or starts running while left opens loading, not from what it showed", async () => {
    const rig = turnsRig();
    for (const chatId of ["chat_a", "chat_b", "chat_c", "chat_d"]) await rig.visit(chatId, "1");

    await act(async () => rig.streams.get("chat_a")?.fail(new Error("chat_a: no such chat")));
    await rig.push("chat_b", "2", "running");
    await act(async () => rig.streams.get("chat_c")?.finish());
    expect(Object.keys(rig.open())).toEqual(["chat_d"]);

    for (const chatId of ["chat_a", "chat_b", "chat_c"]) {
      rig.frames.length = 0;
      rig.asked.length = 0;
      await rig.show(chatId);
      expect(rig.frames[0]).toBe(`${chatId} loading`);
      expect(rig.asked.filter((params) => params["chat"] === chatId)).toEqual([{ chat: chatId }]);
    }
    await rig.end();
  });

  it("a running chat left keeps no watch", async () => {
    const rig = turnsRig();
    await rig.visit("chat_run", "1", "running");
    await rig.show("chat_other");

    expect(Object.keys(rig.open())).toEqual(["chat_other"]);
    await rig.end();
  });

  it("a switch away and back shows the chat at once and never drops a feed both chats read", async () => {
    const state = cell<object>({ kind: "open" });
    const opened: string[] = [];
    const streams = new Map<string, ControlledStream<object>>();
    const stub = {
      state,
      call: async () => ({}),
      watch: (method: string, params: Record<string, unknown>, opts?: { signal?: AbortSignal }) => {
        const stream = createControlledStream<object>(opts?.signal);
        const target = params["chat"] ?? params["folder"];
        const key = `${method}:${typeof target === "string" ? target : ""}`;
        opened.push(key);
        streams.set(key, stream);
        return stream.iterable;
      },
      close: () => state.set({ kind: "closed" }),
    };
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for shared feed lifecycle tests.
    const connection = stub as unknown as Connection;
    const firstFrames: string[] = [];

    function Screen({ chatId }: { readonly chatId: string }) {
      const turns = useTurnsFeed(connection, chatId);
      useCatalogFeed(connection, "/repo");
      useGitFeed(connection, "/repo");
      useWorkFeed(connection, chatId, "turn_1");
      firstFrames.push(`${chatId} ${turns.status}`);
      return null;
    }

    const root = createRoot(document.createElement("div"));
    const show = async (chatId: string): Promise<void> => {
      await act(async () => root.render(createElement(Screen, { key: chatId, chatId })));
      await act(async () =>
        streams
          .get(`turns.watch:${chatId}`)
          ?.push({ chat: { id: chatId }, sequence: "1", runs: [] }),
      );
    };

    await show("chat_a");
    await show("chat_b");
    firstFrames.length = 0;
    await act(async () => root.render(createElement(Screen, { key: "chat_a", chatId: "chat_a" })));

    expect(firstFrames[0]).toBe("chat_a ready");
    expect(opened.filter((key) => key === "turns.watch:chat_a")).toHaveLength(2);
    expect(opened.filter((key) => key === "catalog.watch:/repo")).toHaveLength(1);
    expect(opened.filter((key) => key === "git.watch:/repo")).toHaveLength(1);
    await act(async () => root.unmount());
    connection.close();
  });

  it("deduplicates mounted feeds, retains idle snapshots across remounts, and aborts on connection close", async () => {
    const state = cell<object>({ kind: "open" });
    const opened: {
      readonly key: string;
      readonly stream: ControlledStream<{ readonly id: string }>;
    }[] = [];
    const stub = {
      state,
      call: async () => ({}),
      watch: (method: string, params: Record<string, unknown>, opts?: { signal?: AbortSignal }) => {
        const stream = createControlledStream<{ readonly id: string }>(opts?.signal);
        const chat = typeof params["chat"] === "string" ? params["chat"] : "";
        opened.push({ key: `${method}:${chat}`, stream });
        return stream.iterable;
      },
      close: () => state.set({ kind: "closed" }),
    };
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for shared feed lifecycle tests.
    const connection = stub as unknown as Connection;

    const seenA: unknown[] = [];
    const seenB: unknown[] = [];
    function Watcher({ chatId, seen }: { readonly chatId: string; readonly seen: unknown[] }) {
      const feed = useTerminalsFeed(connection, chatId);
      seen.push(feed.status === "ready" ? feed.data : feed.status);
      return null;
    }

    const unmountBoth = mount(
      createElement(
        "div",
        null,
        createElement(Watcher, { chatId: "chat_a", seen: seenA }),
        createElement(Watcher, { chatId: "chat_a", seen: seenB }),
      ),
    );
    expect(opened).toHaveLength(1);

    await act(async () => opened[0]?.stream.push({ id: "snap1" }));
    expect(seenA.at(-1)).toEqual({ id: "snap1" });
    expect(seenB.at(-1)).toBe(seenA.at(-1));

    unmountBoth();
    expect(opened[0]?.stream.aborted()).toBe(false);

    const seenReenter: unknown[] = [];
    const unmountReenter = mount(createElement(Watcher, { chatId: "chat_a", seen: seenReenter }));
    expect(opened).toHaveLength(1);
    expect(seenReenter[0]).toBe(seenA.at(-1));
    unmountReenter();

    for (let index = 0; index < 15; index += 1) {
      const unmountExtra = mount(
        createElement(Watcher, { chatId: `chat_${String(index)}`, seen: [] }),
      );
      unmountExtra();
    }
    await flush();
    expect(opened[0]?.stream.aborted()).toBe(false);
    const unmountLast = mount(createElement(Watcher, { chatId: "chat_last", seen: [] }));
    unmountLast();
    await flush();
    expect(opened[0]?.stream.aborted()).toBe(true);

    connection.close();
    expect(opened.every((entry) => entry.stream.aborted())).toBe(true);
  });
});

interface Opened {
  readonly method: string;
  readonly params: Record<string, unknown>;
  readonly stream: ControlledStream<object>;
}

function poolConnection(kind = "open") {
  const listeners = new Set<() => void>();
  let now = kind;
  const opened: Opened[] = [];
  const stub = {
    state: {
      get: () => ({ kind: now }),
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    call: async () => ({}),
    watch: (method: string, params: Record<string, unknown>, opts?: { signal?: AbortSignal }) => {
      const stream = createControlledStream<object>(opts?.signal);
      opened.push({ method, params, stream });
      return stream.iterable;
    },
    close: () => {
      now = "closed";
      for (const listener of listeners) listener();
    },
  };
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for shared feed lifecycle tests.
  const connection = stub as unknown as Connection;
  const live = (method: string): Opened[] =>
    opened.filter((each) => each.method === method && !each.stream.aborted());
  return { connection, opened, live, listeners: () => listeners.size };
}

const turnsAt = (chat: string, sequence: string) => ({
  chat: { id: chat },
  sequence,
  runs: [],
  turns: [],
});

function shown(feed: FeedState<{ readonly sequence?: string }>): string {
  return feed.status === "ready" ? `ready@${feed.data.sequence ?? ""}` : feed.status;
}

describe("the shared feed pool", () => {
  it("a feed moved to another connection reads that connection's watch, not the last one's snapshot", async () => {
    const a = poolConnection();
    const b = poolConnection();
    const seen: string[] = [];
    function Probe({ connection }: { readonly connection: Connection }) {
      const feed = useChatsFeed(connection);
      seen.push(feed.status === "ready" ? `ready:${feed.data.chats.length}` : feed.status);
      return null;
    }
    const root = createRoot(document.createElement("div"));
    await act(async () => root.render(createElement(Probe, { connection: a.connection })));
    await act(async () => a.opened[0]?.stream.push({ chats: [{ id: "chat_a" }] }));
    seen.length = 0;
    await act(async () => root.render(createElement(Probe, { connection: b.connection })));

    expect(seen[0]).toBe("loading");
    await act(async () => root.unmount());
  });

  it("a hidden pane shown again draws what its feeds heard while hidden in its first frame", async () => {
    const { connection, live } = poolConnection();
    const seen: string[] = [];
    function Pane() {
      const turns = useTurnsFeed(connection, "chat_1");
      const terminals = useTerminalsFeed(connection, "chat_1");
      seen.push(
        `${shown(turns)} ${terminals.status === "ready" ? terminals.data.cursor : terminals.status}`,
      );
      return null;
    }
    const root = createRoot(document.createElement("div"));
    const render = (mode: "visible" | "hidden") =>
      act(async () =>
        // oxlint-disable-next-line react/no-children-prop -- ActivityProps makes children required, so createElement takes them in the props
        root.render(createElement(Activity, { mode, children: createElement(Pane) })),
      );
    await render("visible");
    await act(async () => {
      live("turns.watch")[0]?.stream.push(turnsAt("chat_1", "1"));
      live("terminals.watch")[0]?.stream.push({ cursor: "1", terminals: [] });
    });
    await render("hidden");
    await act(async () => {
      live("turns.watch")[0]?.stream.push(turnsAt("chat_1", "2"));
      live("terminals.watch")[0]?.stream.push({ cursor: "2", terminals: [] });
    });
    seen.length = 0;
    await render("visible");

    expect(seen[0]).toBe("ready@2 2");
    await act(async () => root.unmount());
  });

  it("a chat retried and left opens from its parked watch when its screen comes back at attempt 0", async () => {
    const { connection, live, opened } = poolConnection();
    const seen: string[] = [];
    function Screen({ chatId, attempt }: { readonly chatId: string; readonly attempt: number }) {
      seen.push(`${chatId}#${String(attempt)} ${shown(useTurnsFeed(connection, chatId, attempt))}`);
      return null;
    }
    const root = createRoot(document.createElement("div"));
    const show = (chatId: string, attempt: number) =>
      act(async () => root.render(createElement(Screen, { key: chatId, chatId, attempt })));
    await show("chat_a", 0);
    await act(async () => opened[0]?.stream.fail(new Error("transient")));
    await show("chat_a", 1);
    await act(async () => live("turns.watch")[0]?.stream.push(turnsAt("chat_a", "1")));
    expect(seen.at(-1)).toBe("chat_a#1 ready@1");
    await show("chat_b", 0);
    seen.length = 0;
    await show("chat_a", 0);

    expect(seen[0]).toBe("chat_a#0 ready@1");
    expect(live("turns.watch").filter((each) => each.params["chat"] === "chat_a")).toHaveLength(1);
    await act(async () => root.unmount());
  });

  it("every reader of a feed that failed recovers when one of them opens it again", async () => {
    const { connection, opened } = poolConnection();
    const first: string[] = [];
    const second: string[] = [];
    function Watcher({ seen }: { readonly seen: string[] }) {
      seen.push(shown(useTurnsFeed(connection, "chat_x")));
      return null;
    }
    const root = createRoot(document.createElement("div"));
    await act(async () =>
      root.render(createElement("div", null, createElement(Watcher, { seen: first }))),
    );
    await act(async () => opened[0]?.stream.fail(new Error("boom")));
    expect(first.at(-1)).toBe("error");
    await act(async () =>
      root.render(
        createElement(
          "div",
          null,
          createElement(Watcher, { seen: first }),
          createElement(Watcher, { seen: second }),
        ),
      ),
    );
    await act(async () => opened[1]?.stream.push(turnsAt("chat_x", "1")));

    expect([first.at(-1), second.at(-1)]).toEqual(["ready@1", "ready@1"]);
    await act(async () => root.unmount());
  });

  it("a watch that ends without an error is opened again by the next reader", async () => {
    const { connection, opened } = poolConnection();
    const seen: string[] = [];
    function Watcher() {
      const terminals = useTerminalsFeed(connection, "chat_end");
      seen.push(terminals.status === "ready" ? terminals.data.cursor : terminals.status);
      return null;
    }
    const root = createRoot(document.createElement("div"));
    await act(async () => root.render(createElement(Watcher)));
    await act(async () => {
      opened[0]?.stream.push({ cursor: "1", terminals: [] });
      opened[0]?.stream.finish();
    });
    await act(async () => root.unmount());
    seen.length = 0;
    const again = createRoot(document.createElement("div"));
    await act(async () => again.render(createElement(Watcher)));

    expect(opened).toHaveLength(2);
    expect(seen[0]).toBe("loading");
    await act(async () => again.unmount());
  });

  it("a warmed chat opens with its rows in the first frame, on the watch the warm opened", async () => {
    const { connection, live, opened } = poolConnection();
    const seen: string[] = [];
    function Screen() {
      seen.push(shown(useTurnsFeed(connection, "chat_w")));
      return null;
    }
    const letGo = warmTurnsFeed(connection, "chat_w");
    await act(async () => live("turns.watch")[0]?.stream.push(turnsAt("chat_w", "1")));
    const root = createRoot(document.createElement("div"));
    await act(async () => root.render(createElement(Screen)));
    letGo();

    expect(seen[0]).toBe("ready@1");
    expect(opened.filter((each) => each.method === "turns.watch")).toHaveLength(1);
    await act(async () => root.unmount());
  });

  it("a warm let go without its screen leaves one watch after the chat's sequence, and none for a running chat", async () => {
    const { connection, live } = poolConnection();
    const still = warmTurnsFeed(connection, "chat_still");
    const running = warmTurnsFeed(connection, "chat_running");
    await act(async () => {
      for (const each of live("turns.watch")) {
        const chat = String(each.params["chat"]);
        each.stream.push({
          ...turnsAt(chat, "1"),
          runs: chat === "chat_running" ? [{ id: "run", status: "running" }] : [],
        });
      }
    });
    await act(async () => {
      still();
      running();
    });

    expect(live("turns.watch").map((each) => each.params)).toEqual([
      { chat: "chat_still", after: "1" },
    ]);
  });

  it("a feed read on a connection that is already closed leaves no listener on its state", async () => {
    const closed = poolConnection("closed");
    function Probe() {
      useTurnsFeed(closed.connection, "chat_1");
      return null;
    }
    const root = createRoot(document.createElement("div"));
    await act(async () => root.render(createElement(Probe)));
    await act(async () => root.unmount());

    expect(closed.listeners()).toBe(0);
  });
});
