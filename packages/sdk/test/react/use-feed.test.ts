// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection, ConnectionState } from "../../src/connect/index.ts";
import { cell } from "../../src/connect/live.ts";
import { ServerError } from "../../src/server/client.ts";
import type { ChatsListChange } from "../../src/server/client.ts";
import type { Document } from "happy-dom";
import { Activity, act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  readTurns,
  subscribeSnapshot,
  turnsLag,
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
      if (waiting !== undefined) {
        const target = waiting;
        waiting = undefined;
        target.reject(error);
      }
    },
    finish() {
      finished = true;
      if (waiting !== undefined) {
        const target = waiting;
        waiting = undefined;
        target.resolve({ value: undefined, done: true });
      }
    },
    aborted: () => aborted,
    iterable,
  };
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
  const { connection, opened, live } = poolConnection();
  const watches = (): Opened[] => opened.filter((each) => each.method === "turns.watch");
  const stream = (chatId: string) =>
    watches().findLast((each) => each.params["chat"] === chatId)?.stream;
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
    await act(async () => stream(chatId)?.push(snapshot(chatId, sequence, status)));
  };

  return {
    frames,
    asked: () => watches().map((each) => each.params),
    stream,
    show,
    push,
    open: () => live("turns.watch").map((each) => each.params["chat"]),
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

function pageVisibility(first: "hidden" | "visible") {
  let state = first;
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });

  return {
    become: (next: "hidden" | "visible"): void => {
      state = next;
      const event = document.createEvent("Event");
      event.initEvent("visibilitychange");
      document.dispatchEvent(event);
    },
    restore: (): void => {
      state = "visible";
    },
  };
}

describe("a hidden window", () => {
  it("renders a chat's first snapshot, then nothing until it is seen, and then only the latest", async () => {
    const page = pageVisibility("hidden");
    const rig = turnsRig();
    try {
      await rig.visit("a", "1", "running");
      await rig.push("a", "2", "running");
      await rig.push("a", "3", "running");
      await rig.push("a", "4", "running");
      expect(rig.frames).toEqual(["a loading", "a@1"]);

      await act(async () => page.become("visible"));
      expect(rig.frames).toEqual(["a loading", "a@1", "a@4"]);

      await rig.push("a", "5", "running");
      expect(rig.frames.at(-1)).toBe("a@5");
    } finally {
      page.restore();
      await rig.end();
    }
  });

  it("still hears of an ended run's error at once", async () => {
    const page = pageVisibility("hidden");
    const rig = turnsRig();
    try {
      await rig.visit("a", "1", "running");
      await act(async () => rig.stream("a")?.fail(new Error("gone")));
      expect(rig.frames.at(-1)).toBe("a error");
    } finally {
      page.restore();
      await rig.end();
    }
  });
});

describe("feed hooks initial states", () => {
  it("returns idle when optional keys are absent and loading when active", () => {
    const { connection } = poolConnection();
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
  it("a chat left keeps no watch, and opens at what it showed with a watch after that", async () => {
    const rig = turnsRig();
    await rig.visit("chat_run", "1", "running");
    await rig.visit("chat_still", "2");
    await rig.show("chat_other");

    expect(rig.open()).toEqual(["chat_other"]);
    rig.frames.length = 0;
    await rig.show("chat_run");
    await rig.show("chat_still");
    expect(rig.frames).toEqual(["chat_run@1", "chat_still@2"]);
    expect(rig.asked().slice(-2)).toEqual([
      { chat: "chat_run", after: "1" },
      { chat: "chat_still", after: "2" },
    ]);
    await rig.push("chat_still", "3");
    expect(rig.frames.at(-1)).toBe("chat_still@3");
    await rig.end();
  });

  it("a chat left before its first snapshot still takes it, and opens at it", async () => {
    const rig = turnsRig();
    await rig.show("chat_a");
    await rig.show("chat_b");
    await rig.push("chat_a", "1");

    rig.frames.length = 0;
    await rig.show("chat_a");
    expect(rig.frames[0]).toBe("chat_a@1");
    await rig.end();
  });

  it("128 chats left open at what they showed, and the one left longest ago reads again", async () => {
    const rig = turnsRig();
    for (let index = 0; index < 130; index += 1) await rig.visit(`chat_${String(index)}`, "1");

    rig.frames.length = 0;
    await rig.show("chat_0");
    expect(rig.frames[0]).toBe("chat_0 loading");
    rig.frames.length = 0;
    await rig.show("chat_10");
    expect(rig.frames[0]).toBe("chat_10@1");
    await rig.end();
  });

  it("a switch away and back shows the chat at once and never drops a feed both chats read", async () => {
    const { connection, opened } = poolConnection();
    const watches = (method: string, target: string): Opened[] =>
      opened.filter(
        ({ method: name, params }) =>
          name === method && (params["chat"] ?? params["folder"]) === target,
      );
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
        watches("turns.watch", chatId)
          .at(-1)
          ?.stream.push({ chat: { id: chatId }, sequence: "1", runs: [] }),
      );
    };

    await show("chat_a");
    await show("chat_b");
    firstFrames.length = 0;
    await act(async () => root.render(createElement(Screen, { key: "chat_a", chatId: "chat_a" })));

    expect(firstFrames[0]).toBe("chat_a ready");
    expect(watches("turns.watch", "chat_a")).toHaveLength(2);
    expect(watches("catalog.watch", "/repo")).toHaveLength(1);
    expect(watches("git.watch", "/repo")).toHaveLength(1);
    await act(async () => root.unmount());
    connection.close();
  });

  it("deduplicates mounted feeds, retains idle snapshots across remounts, and aborts on connection close", async () => {
    const { connection, opened } = poolConnection();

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

function poolConnection(kind = "open", call: () => Promise<object> = async () => ({})) {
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
    call,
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
  it("a feed one server refused starts again on the next server that answers", async () => {
    const pool = poolConnection();
    const server = { version: "1", build: "old", schema: "s", id: "server_1", name: "Studio" };
    const state = cell<ConnectionState>({ kind: "open", server, fit: "fits" });
    const connection = { ...pool.connection, state };
    const seen: string[] = [];
    function Probe() {
      seen.push(useChatsFeed(connection).status);
      return null;
    }
    const root = createRoot(document.createElement("div"));
    await act(async () => root.render(createElement(Probe)));
    await act(async () =>
      pool.opened[0]?.stream.fail(new Error("This needs a newer Nyte server.")),
    );
    expect(seen.at(-1)).toBe("error");

    await act(async () => state.set({ kind: "away", reason: "gone", since: 0, unstable: false }));
    expect(pool.opened).toHaveLength(1);
    await act(async () =>
      state.set({ kind: "open", server: { ...server, build: "new" }, fit: "fits" }),
    );
    expect(pool.opened).toHaveLength(2);
    await act(async () => pool.opened[1]?.stream.push({ chats: [] }));
    expect(seen.at(-1)).toBe("ready");
    await act(async () => root.unmount());
  });

  it("a feed that failed inside the server keeps what it last showed, and follows again by itself while the connection stays up", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { connection, opened } = poolConnection();
      const seen: FeedState<ChatsListChange>[] = [];
      function Probe() {
        seen.push(useChatsFeed(connection));
        return null;
      }
      const root = createRoot(document.createElement("div"));
      await act(async () => root.render(createElement(Probe)));
      await act(async () => opened[0]?.stream.push({ chats: [{ id: "chat_a" }] }));
      await act(async () =>
        opened[0]?.stream.fail(new ServerError("internal", "database is locked")),
      );
      expect(seen.at(-1)).toMatchObject({
        status: "error",
        last: { chats: [{ id: "chat_a" }] },
      });

      await act(async () => vi.advanceTimersByTime(5000));
      expect(opened).toHaveLength(2);
      await act(async () => opened[1]?.stream.push({ chats: [{ id: "chat_b" }] }));
      expect(seen.at(-1)).toMatchObject({ status: "ready", data: { chats: [{ id: "chat_b" }] } });
      await act(async () => root.unmount());
    } finally {
      vi.useRealTimers();
    }
  });

  it("a feed the server refused for good isn't asked for again on the same connection", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { connection, opened } = poolConnection();
      function Probe() {
        useTurnsFeed(connection, "chat_gone");
        return null;
      }
      const root = createRoot(document.createElement("div"));
      await act(async () => root.render(createElement(Probe)));
      await act(async () => opened[0]?.stream.fail(new ServerError("not_found", "no such chat")));
      await act(async () => vi.advanceTimersByTime(60_000));

      expect(opened).toHaveLength(1);
      await act(async () => root.unmount());
    } finally {
      vi.useRealTimers();
    }
  });

  it("a git feed that failed says why, follows again by itself, and shows what it hears", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { connection, live, opened } = poolConnection();
      const seen: string[] = [];
      function Probe() {
        const git = useGitFeed(connection, "/r");
        seen.push(git.status === "error" ? git.message : git.status);
        return null;
      }
      const root = createRoot(document.createElement("div"));
      await act(async () => root.render(createElement(Probe)));
      await act(async () => opened[0]?.stream.fail(new Error("index file corrupt")));
      expect(seen.at(-1)).toBe("index file corrupt");

      await act(async () => vi.advanceTimersByTime(5000));
      expect(opened).toHaveLength(2);
      expect(seen.at(-1)).toBe("index file corrupt");
      await act(async () => live("git.watch").at(-1)?.stream.push({ cursor: "2", files: [] }));
      expect(seen.at(-1)).toBe("ready");

      await act(async () => root.unmount());
    } finally {
      vi.useRealTimers();
    }
  });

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
      const terminals = useTerminalsFeed(connection, "chat_1");
      seen.push(terminals.status === "ready" ? terminals.data.cursor : terminals.status);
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
      live("terminals.watch")[0]?.stream.push({ cursor: "1", terminals: [] });
    });
    await render("hidden");
    await act(async () => {
      live("terminals.watch")[0]?.stream.push({ cursor: "2", terminals: [] });
    });
    seen.length = 0;
    await render("visible");

    expect(seen[0]).toBe("2");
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
    warmTurnsFeed(connection, "chat_w");
    await act(async () => live("turns.watch")[0]?.stream.push(turnsAt("chat_w", "1")));
    const root = createRoot(document.createElement("div"));
    await act(async () => root.render(createElement(Screen)));

    expect(seen[0]).toBe("ready@1");
    expect(opened.filter((each) => each.method === "turns.watch")).toHaveLength(1);
    await act(async () => root.unmount());
  });

  it("a read never replaces a newer snapshot, and shows until the watch answers when it is ahead", async () => {
    const answers = ["5", "3", "7"];
    const { connection, live } = poolConnection("open", async () =>
      turnsAt("chat_1", answers.shift() ?? ""),
    );
    const { signal } = new AbortController();
    const seen: string[] = [];
    function Screen() {
      seen.push(shown(useTurnsFeed(connection, "chat_1")));
      return null;
    }
    await readTurns(connection, "chat_1", signal);
    await readTurns(connection, "chat_1", signal);
    const root = createRoot(document.createElement("div"));
    await act(async () => root.render(createElement(Screen)));
    await act(async () => readTurns(connection, "chat_1", signal));
    await act(async () => live("turns.watch")[0]?.stream.push(turnsAt("chat_1", "6")));
    await act(async () => live("turns.watch")[0]?.stream.push(turnsAt("chat_1", "8")));

    expect(seen).toEqual(["ready@5", "ready@7", "ready@8"]);
    await act(async () => root.unmount());
  });

  it("a chat is behind until it is read, once its row moves, and when it was marked read elsewhere", async () => {
    const answer = { id: "a", created_at: "", sequence: "5", text: "" };
    const { connection } = poolConnection("open", async () => ({
      ...turnsAt("chat_1", "5"),
      read_through: "4",
      turns: [{ id: "t", answer }],
    }));
    const row = { id: "chat_1", title: "", created_at: "", updated_at: "", sequence: "5" };

    expect(turnsLag(connection, row)).toBe(Infinity);
    await readTurns(connection, "chat_1", new AbortController().signal);
    expect(turnsLag(connection, { ...row, unread: true })).toBe(0);
    expect(turnsLag(connection, { ...row, sequence: "9", unread: true })).toBe(4);
    expect(turnsLag(connection, row)).toBe(1);

    warmTurnsFeed(connection, "chat_1");
    expect(turnsLag(connection, { ...row, sequence: "9" })).toBe(0);
  });

  it("another server's chats are not drawn from what the last one sent", async () => {
    const pool = poolConnection("open", async () => turnsAt("chat_1", "900"));
    const server = { version: "1", build: "b", schema: "s", id: "server_1", name: "Studio" };
    const state = cell<ConnectionState>({ kind: "open", server, fit: "fits" });
    const connection = { ...pool.connection, state };
    const row = { id: "chat_1", title: "", created_at: "", updated_at: "", sequence: "3" };
    await readTurns(connection, "chat_1", new AbortController().signal);

    state.set({ kind: "open", server: { ...server, build: "c" }, fit: "fits" });
    expect(turnsLag(connection, row)).toBeLessThanOrEqual(0);
    state.set({ kind: "open", server: { ...server, id: "server_2" }, fit: "fits" });
    expect(turnsLag(connection, row)).toBe(Infinity);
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
