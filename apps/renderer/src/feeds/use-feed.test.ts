import type { Connection } from "@nyte-ai/sdk/connect";
import type { ChatsRow, ChatsStep, ChatsTurn } from "@nyte-ai/sdk/server";
import { describe, expect, it, vi } from "vitest";
import { beforeChat, displayChats, readChatPages } from "./chat-pages.ts";
import { createFeedRegistry, resolveControlUrl } from "./connection.ts";
import { toChatsSnapshot, toTurnsSnapshot, toWorkSnapshot } from "./use-feed.ts";

function row(id: string, sequence: string, overrides: Partial<ChatsRow> = {}): ChatsRow {
  return {
    id,
    title: `Chat ${id}`,
    created_at: "2026-12-10T00:00:00Z",
    updated_at: "2026-12-10T00:00:00Z",
    sequence,
    ...overrides,
  };
}

function turn(id: string, run: string, overrides: Partial<ChatsTurn> = {}): ChatsTurn {
  return {
    id,
    created_at: "2026-12-10T00:00:00Z",
    sequence: "1",
    run,
    text: `Prompt ${id}`,
    work: {},
    ...overrides,
  };
}

function step(key: string, entry: string, overrides: Partial<ChatsStep> = {}): ChatsStep {
  return {
    created_at: "2026-12-10T00:00:00Z",
    key,
    entry,
    kind: "tool",
    name: "read",
    label: "Read file",
    ...overrides,
  };
}

function stubConnection(): Connection {
  return {
    state: {
      get: () => ({ kind: "connecting" }),
      subscribe: () => () => undefined,
    },
    outbox: {
      get: () => [],
      subscribe: () => () => undefined,
      send: () => "entry_stub",
      edit: () => "entry_stub",
      discard: () => undefined,
    },
    call: () => Promise.reject(new Error("unused in unit test")),
    watch: () => ({
      [Symbol.asyncIterator]: () => ({
        next: () => Promise.resolve({ done: true as const, value: undefined }),
      }),
    }),
    wake: () => undefined,
    close: () => undefined,
  };
}

describe("toChatsSnapshot", () => {
  it("maps a whole replaceable chats.watch snapshot directly", () => {
    const snap = toChatsSnapshot({
      chats: [row("c2", "20"), row("c1", "10")],
      more: true,
    });

    expect(snap.chats.map((item) => item.id)).toEqual(["c2", "c1"]);
    expect(snap.more).toBe(true);
  });

  it("shows off-window pins once", () => {
    const visiblePin = row("recent", "50", { pinned: true });
    const oldPin = row("old", "3", { pinned: true, title: "New title" });
    const snap = toChatsSnapshot({
      chats: [visiblePin, row("last", "40"), row("child", "60", { parent: "recent" })],
      pinned: [visiblePin, oldPin],
      more: true,
    });
    const chats = displayChats(snap.chats, snap.pinned);
    expect(chats.map((chat) => chat.id)).toEqual(["recent", "last", "child", "old"]);
    expect(chats.filter((chat) => chat.pinned)).toEqual([visiblePin, oldPin]);
    expect(displayChats(snap.chats)).not.toContain(oldPin);
  });

  it("defaults more to false when omitted", () => {
    const snap = toChatsSnapshot({ chats: [] });

    expect(snap.chats).toEqual([]);
    expect(snap.more).toBe(false);
  });
});

describe("toTurnsSnapshot", () => {
  it("projects every field of a whole turns.watch snapshot including live items", () => {
    const snap = toTurnsSnapshot({
      read_through: "42",
      chat: { id: "c1", title: "Demo", held: false },
      head: "e1",
      turns: [
        turn("e1", "r1", {
          answer: { id: "e2", text: "Done", created_at: "2026-12-10T00:00:00Z" },
        }),
      ],
      runs: [{ id: "r1", status: "running", created_at: "2026-12-10T00:00:00Z" }],
      earlier: "e0",
      inbox: [{ id: "i1", delivery: "steer", text: "Follow up" }],
      waiting: 1,
      waiting_ids: ["i1"],
      live: {
        run: "r1",
        items: [{ id: "m1", kind: "text", offset: 0, text: "Streaming answer" }],
      },
    });

    expect(snap.chat.id).toBe("c1");
    expect(snap.readThrough).toBe("42");
    expect(snap.head).toBe("e1");
    expect(snap.turns).toHaveLength(1);
    expect(snap.runs).toHaveLength(1);
    expect(snap.earlier).toBe("e0");
    expect(snap.inbox).toHaveLength(1);
    expect(snap.waiting).toBe(1);
    expect(snap.waitingIds).toEqual(["i1"]);
    expect(snap.live?.items[0]?.text).toBe("Streaming answer");
  });

  it("preserves required snapshot fields and defaults optional waiting fields", () => {
    const turns: ChatsTurn[] = [];
    const runs = [{ id: "r1", status: "completed" as const, created_at: "2026-12-10T00:00:00Z" }];
    const inbox = [{ id: "i1", delivery: "queue" as const, text: "Next" }];

    const snap = toTurnsSnapshot({
      read_through: "0",
      chat: { id: "c2", title: "Minimal", held: true },
      turns,
      runs,
      inbox,
    });

    expect(snap.chat).toEqual({ id: "c2", title: "Minimal", held: true });
    expect(snap.turns).toBe(turns);
    expect(snap.runs).toBe(runs);
    expect(snap.inbox).toBe(inbox);
    expect(snap.head).toBeUndefined();
    expect(snap.earlier).toBeUndefined();
    expect(snap.live).toBeUndefined();
    expect(snap.waiting).toBe(0);
    expect(snap.waitingIds).toEqual([]);
  });
});

describe("toWorkSnapshot", () => {
  it("projects a whole work.watch snapshot directly", () => {
    const steps = [step("call:1", "e2", { outcome: "ok" })];
    const snap = toWorkSnapshot({
      head: "e2",
      steps,
      earlier: "call:0",
      live: { run: "r1", items: [{ id: "t1", kind: "thinking", offset: 0, text: "Plan" }] },
    });

    expect(snap.head).toBe("e2");
    expect(snap.steps).toBe(steps);
    expect(snap.earlier).toBe("call:0");
    expect(snap.live?.items[0]?.text).toBe("Plan");
  });
});

describe("createFeedRegistry", () => {
  it("tracks open feeds accurately and stays idempotent on double release", () => {
    const registry = createFeedRegistry(stubConnection());

    expect(registry.openFeedCount()).toBe(0);

    const stopChats = registry.trackFeed("chats.watch");
    const stopTurns = registry.trackFeed("turns.watch:c1");
    const stopActivity = registry.trackFeed("activity.watch");

    expect(registry.openFeedCount()).toBe(3);
    expect(registry.openFeeds()).toEqual(["chats.watch", "turns.watch:c1", "activity.watch"]);

    stopTurns();
    stopTurns();

    expect(registry.openFeedCount()).toBe(2);
    expect(registry.openFeeds()).toEqual(["chats.watch", "activity.watch"]);

    stopChats();
    stopActivity();

    expect(registry.openFeedCount()).toBe(0);
    expect(registry.openFeeds()).toEqual([]);
  });
});

describe("resolveControlUrl", () => {
  it("prefers the ws query parameter when provided", () => {
    expect(
      resolveControlUrl({
        protocol: "http:",
        host: "127.0.0.1:4000",
        search: "?ws=ws%3A%2F%2F127.0.0.1%3A9999%2Fapi%2Fcontrol",
      }),
    ).toBe("ws://127.0.0.1:9999/api/control");
  });

  it("derives ws and wss URLs from location protocol and host", () => {
    expect(resolveControlUrl({ protocol: "http:", host: "127.0.0.1:7777", search: "" })).toBe(
      "ws://127.0.0.1:7777/api/control",
    );
    expect(resolveControlUrl({ protocol: "https:", host: "mac.tailnet.ts.net", search: "" })).toBe(
      "wss://mac.tailnet.ts.net/api/control",
    );
  });
});

it("pages older title matches from the last root, ignoring live children", async () => {
  const before = beforeChat([row("root", "9"), row("child", "12", { parent: "root" })]);
  const call = vi
    .fn<Connection["call"]>()
    .mockResolvedValueOnce({ chats: [row("a", "8")], more: true })
    .mockResolvedValueOnce({ chats: [row("b", "7")] });
  const signal = new AbortController().signal;
  const result = await readChatPages({ call }, { before, query: "title" }, 3, signal);
  expect(call.mock.calls).toEqual([
    ["chats.list", { before: { chat: "root", sequence: "9" }, query: "title" }, { signal }],
    ["chats.list", { before: { chat: "a", sequence: "8" }, query: "title" }, { signal }],
  ]);
  expect(result.chats.map((chat) => chat.id)).toEqual(["a", "b"]);
  expect(result.more).toBe(false);
});

it("reads child summaries using only the chosen parent's cursor", async () => {
  const call = vi
    .fn<Connection["call"]>()
    .mockResolvedValueOnce({ chats: [row("child", "7", { parent: "parent" })], more: true })
    .mockResolvedValueOnce({ chats: [row("older-child", "3", { parent: "parent" })] });
  const signal = new AbortController().signal;
  const page = await readChatPages({ call }, { parent: "parent" }, 2, signal);
  expect(call).toHaveBeenLastCalledWith(
    "chats.list",
    { parent: "parent", before: { chat: "child", sequence: "7" } },
    { signal },
  );
  expect(page.chats.map((chat) => chat.id)).toEqual(["child", "older-child"]);
});
