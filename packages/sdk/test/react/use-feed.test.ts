// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "../../src/connect/index.ts";
import { cell } from "../../src/connect/live.ts";
import type { ChatsListChange } from "../../src/server/client.ts";
import type { Document } from "happy-dom";
import { act, createElement } from "react";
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
  useTurnsFeed,
  useWorkFeed,
  useWorkspacesFeed,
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
  readonly aborted: () => boolean;
  readonly iterable: AsyncIterable<T>;
}

function createControlledStream<T>(signal?: AbortSignal): ControlledStream<T> {
  const queue: T[] = [];
  let waiting:
    | { readonly resolve: (r: IteratorResult<T>) => void; readonly reject: (e: unknown) => void }
    | undefined;
  let failure: Error | undefined;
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
      const feed = useTurnsFeed(connection, chatId);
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

    for (const chatId of ["chat_b", "chat_c", "chat_d"]) {
      const unmountExtra = mount(createElement(Watcher, { chatId, seen: [] }));
      unmountExtra();
    }
    expect(opened[0]?.stream.aborted()).toBe(true);

    connection.close();
    expect(opened.every((entry) => entry.stream.aborted())).toBe(true);
  });
});
