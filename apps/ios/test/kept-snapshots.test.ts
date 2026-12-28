import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FeedState } from "@nyte-ai/sdk/react";
import type {
  ChatsChange,
  ChatsRow,
  ChatsRunView,
  ChatsStep,
  ChatsTurn,
  IdChat,
} from "@nyte-ai/sdk/server";
import { transcriptTurns } from "@nyte-ai/sdk/view";
import {
  readKeptTranscript,
  sameSettledSnapshot,
  writeKeptTranscript,
} from "../src/chat/kept-transcript.ts";
import { createTranscriptItems } from "../src/chat/transcript-items.ts";
import {
  WARM_CHATS,
  createTranscriptWarmer,
  openChatLoading,
} from "../src/chat/warm-transcripts.ts";
import type { ReadSnapshot } from "../src/chat/warm-transcripts.ts";
import { readKeptChats, writeKeptChats } from "../src/inbox/kept-chats.ts";
import { debounced, keptGroup, utf8Bytes } from "../src/store/kept.ts";
import type { KeptStorage } from "../src/store/kept.ts";

const AT = "2026-12-11T16:58:01.000Z";

interface FakeStorage extends KeptStorage {
  readonly entries: Map<string, string>;
  readonly reads: string[];
  readonly writes: string[];
}

function storage(): FakeStorage {
  const entries = new Map<string, string>();
  const reads: string[] = [];
  const writes: string[] = [];

  return {
    entries,
    reads,
    writes,
    getString(key) {
      reads.push(key);
      return entries.get(key);
    },
    set(key, value) {
      writes.push(key);
      entries.set(key, value);
    },
    remove: (key) => entries.delete(key),
    getAllKeys: () => [...entries.keys()],
  };
}

function turn(id: string, run: string, extra: Partial<ChatsTurn> = {}): ChatsTurn {
  return {
    id,
    run,
    created_at: AT,
    sequence: "1",
    text: `prompt ${id}`,
    work: {},
    steps: [],
    ...extra,
  };
}

function run(id: string, status: ChatsRunView["status"]): ChatsRunView {
  return { id, status, created_at: AT };
}

function step(key: string, entry: string, text: string): ChatsStep {
  return { key, entry, created_at: AT, ended_at: AT, sequence: "5", kind: "thinking", text };
}

function row(id: string, updated = AT, extra: Partial<ChatsRow> = {}): ChatsRow {
  return { id, title: id, created_at: AT, updated_at: updated, sequence: "1", ...extra };
}

function change(turns: ChatsTurn[], runs: ChatsRunView[], extra: Partial<ChatsChange> = {}) {
  return {
    read_through: "3",
    chat: { id: "chat_1", title: "Fix the build", held: false },
    turns,
    runs,
    inbox: [],
    ...extra,
  } satisfies ChatsChange;
}

describe("a kept group", () => {
  const group = (version = "1") =>
    keptGroup<string>({ name: "test", version, limit: 3, maxBytes: 200 });

  it("keeps the most recently written entries and drops the oldest past its limit", () => {
    const kept = group();
    const store = storage();

    for (const id of ["a", "b", "c", "d"]) kept.write(store, id, id);

    expect(kept.read(store, "a")).toBeUndefined();
    expect(store.entries.has("kept:test:a")).toBe(false);

    kept.write(store, "b", "b again");
    kept.write(store, "e", "e");

    expect(kept.read(store, "c")).toBeUndefined();
    expect(["e", "b", "d"].map((id) => kept.read(store, id))).toEqual(["e", "b again", "d"]);
  });

  it("refuses an entry over its byte cap and forgets the one it replaces", () => {
    const kept = group();
    const store = storage();

    expect(kept.write(store, "a", "small")).toBe(true);
    expect(kept.write(store, "a", "x".repeat(300))).toBe(false);
    expect(kept.read(store, "a")).toBeUndefined();
  });

  it("counts bytes, not characters", () => {
    const kept = group();
    const store = storage();

    expect(kept.write(store, "a", "é".repeat(110))).toBe(false);
    expect(kept.write(store, "a", "e".repeat(110))).toBe(true);
  });

  it("drops every entry written under another version", () => {
    const store = storage();
    group("1").write(store, "a", "old");
    store.set("unrelated", "stays");

    const next = group("2");

    expect(next.read(store, "a")).toBeUndefined();
    expect([...store.entries.keys()]).toEqual(["unrelated"]);
  });

  it("deletes an entry that no longer parses", () => {
    const kept = group();
    const store = storage();
    kept.write(store, "a", "a");
    store.set("kept:test:a", "{not json");

    expect(kept.read(store, "a")).toBeUndefined();
    expect(store.entries.has("kept:test:a")).toBe(false);
  });

  it("doesn't write an entry again when it is unchanged", () => {
    const kept = group();
    const store = storage();
    kept.write(store, "a", "a");
    const writesBefore = store.writes.filter((key) => key === "kept:test:a").length;
    const readsBefore = store.reads.filter((key) => key === "kept:test:a").length;

    kept.write(store, "a", "a");

    expect(store.writes.filter((key) => key === "kept:test:a").length).toBe(writesBefore);
    expect(store.reads.filter((key) => key === "kept:test:a").length).toBe(readsBefore);
  });

  it("measures UTF-8 byte lengths identically to TextEncoder without allocating", () => {
    const encoder = new TextEncoder();
    const samples = [
      "",
      "plain ascii 123",
      "café résumé naïve",
      "ellipsis… € 日本語",
      "rocket 🚀 family 👨‍👩‍👧‍👦",
      "lone high \uD800 and low \uDFFF and trailing \uD83D",
    ];
    for (const sample of samples) {
      expect(utf8Bytes(sample)).toBe(encoder.encode(sample).byteLength);
    }
  });
});

describe("debounced writes", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("writes the latest once changes stop, at most once per wait", () => {
    const writes: string[] = [];
    const keeper = debounced({ wait: 1500, maxWait: 5000 });

    keeper.schedule(() => writes.push("one"));
    vi.advanceTimersByTime(1000);
    keeper.schedule(() => writes.push("two"));
    vi.advanceTimersByTime(1000);
    expect(writes).toEqual([]);

    vi.advanceTimersByTime(500);
    expect(writes).toEqual(["two"]);

    vi.advanceTimersByTime(10_000);
    expect(writes).toEqual(["two"]);
  });

  it("writes while a stream keeps changing, once the longest wait passes", () => {
    const writes: number[] = [];
    const keeper = debounced({ wait: 1500, maxWait: 5000 });

    for (let at = 0; at < 6000; at += 100) {
      keeper.schedule(() => writes.push(at));
      vi.advanceTimersByTime(100);
    }

    expect(writes).toEqual([4900]);
  });

  it("writes at once on flush, and not again after", () => {
    const writes: string[] = [];
    const keeper = debounced({ wait: 1500, maxWait: 5000 });

    keeper.schedule(() => writes.push("leaving"));
    keeper.flush();
    keeper.flush();
    vi.advanceTimersByTime(5000);

    expect(writes).toEqual(["leaving"]);
  });
});

describe("a kept transcript", () => {
  const turns = [
    turn("entry_1", "run_1", { steps: [step("s1", "entry_1", "Read the logs")] }),
    turn("entry_2", "run_2", {
      steps: [step("s2", "entry_2", "Try the fix")],
      earlier_steps: "s2",
    }),
  ];
  const runs = [run("run_1", "completed"), run("run_2", "running")];
  const working = change(turns, runs, {
    earlier: "entry_older",
    live: { run: "run_2", items: [{ id: "live_1", kind: "text", text: "Half a sen" }] },
  });

  it("leaves out what was still streaming, keeps each turn's steps and earlier page, and reads back as written", () => {
    const store = storage();

    expect(writeKeptTranscript(store, "chat_1", working)).toBe(true);
    expect(readKeptTranscript(store, "chat_1")).toStrictEqual(
      change(turns, runs, { earlier: "entry_older" }),
    );
  });

  it("keeps only the newest whole turns, steps counted, that fit, with no earlier page", () => {
    const store = storage();
    const long = Array.from({ length: 40 }, (_, index) =>
      turn(`entry_${String(index)}`, `run_${String(index)}`, {
        steps: [step(`s${String(index)}`, `entry_${String(index)}`, "x".repeat(1000))],
      }),
    );
    const snapshot = change(
      long,
      long.map((one) => run(one.run, "completed")),
      { earlier: "entry_older" },
    );
    expect(writeKeptTranscript(store, "chat_1", snapshot, 20_000)).toBe(true);
    const kept = readKeptTranscript(store, "chat_1");
    const count = kept?.turns.length ?? 0;

    expect(count).toBeGreaterThan(5);
    expect(count).toBeLessThan(40);
    expect(kept?.turns).toEqual(long.slice(40 - count));
    expect(kept?.earlier).toBeUndefined();
    expect(JSON.stringify(kept).length).toBeLessThan(20_000);
  });

  it("treats snapshots differing only in live as identical settled state", () => {
    const base = change(turns, runs);
    const streaming = {
      ...base,
      live: { run: "run_2", items: [{ id: "live_1", kind: "text" as const, text: "More text" }] },
    };
    const updatedTurns = { ...base, turns: [...base.turns] };

    expect(sameSettledSnapshot(base, streaming)).toBe(true);
    expect(
      sameSettledSnapshot(base, { ...base, withdrawn: [{ id: "entry_9", text: "Back" }] }),
    ).toBe(true);
    expect(sameSettledSnapshot(base, updatedTurns)).toBe(false);
    expect(sameSettledSnapshot(base, { ...base, read_through: "4" })).toBe(false);
    expect(sameSettledSnapshot(base, { ...base, sequence: "9" })).toBe(false);
    expect(sameSettledSnapshot(base, { ...base, earlier: "entry_0" })).toBe(false);
  });
});

describe("a kept working turn", () => {
  const snapshot = change(
    [turn("entry_1", "run_1", { steps: [step("s1", "entry_1", "Thinking")] })],
    [{ ...run("run_1", "running"), retry: { attempt: 2, until: AT, reason: "overloaded" } }],
  );

  function workRow(fresh: boolean) {
    const views = transcriptTurns({
      turns: snapshot.turns,
      runs: snapshot.runs,
      work: new Map(
        snapshot.turns.map((one) => [
          one.id,
          { status: "ready" as const, data: { steps: one.steps } },
        ]),
      ),
      live: snapshot.live,
    });
    const items = createTranscriptItems()({
      turns: views,
      runs: snapshot.runs,
      inbox: [],
      held: false,
      unsent: [],
      parent: undefined,
      earlier: false,
      unread: undefined,
      compacting: false,
      fresh,
    });

    return items.find((item) => item.row.kind === "work")?.row;
  }

  it("reads as last seen working, with no clock, until the server answers", () => {
    expect(workRow(false)).toMatchObject({
      kind: "work",
      words: { tone: "stale", lead: "Last seen working" },
      startedAt: undefined,
    });
  });

  it("reads as working once the server's snapshot is drawn", () => {
    expect(workRow(true)).toMatchObject({ kind: "work", words: { tone: "retrying" } });
  });
});

describe("the kept chats list", () => {
  const rows = Array.from({ length: 120 }, (_, index) => row(`chat_${String(index)}`));

  it("keeps the first hundred chats and shows as many as the watch asks for", () => {
    const store = storage();

    expect(writeKeptChats(store, { chats: rows, pinned: [row("chat_pin")], limit: 150 })).toBe(
      true,
    );

    const shown = readKeptChats(store, 50);
    expect(shown?.chats).toHaveLength(50);
    expect(shown?.pinned?.map((one) => one.id)).toEqual(["chat_pin"]);
    expect(shown).toMatchObject({ more: true, limit: 50 });
    expect(readKeptChats(store, 200)).toMatchObject({ more: true, limit: 100 });
  });

  it("keeps the subagents at work with their chats, and doesn't count them as more chats", () => {
    const store = storage();
    const working = row("chat_child", AT, { parent: "chat_0", status: "running" });

    writeKeptChats(store, { chats: [...rows.slice(0, 50), working], limit: 50 });
    const full = readKeptChats(store, 50);

    expect(full?.chats.at(-1)?.id).toBe("chat_child");
    expect(full?.more).toBeFalsy();

    writeKeptChats(store, { chats: [...rows, working], limit: 150 });
    const cut = readKeptChats(store, 50);

    expect(cut?.chats).toHaveLength(51);
    expect(cut?.chats.at(-1)?.id).toBe("chat_child");
    expect(cut?.more).toBe(true);
  });

  it("has nothing to show before the server ever sent a list", () => {
    expect(readKeptChats(storage(), 50)).toBeUndefined();
  });
});

describe("warming the newest chats' transcripts", () => {
  const snapshot = (chat: IdChat): ChatsChange =>
    change([], [], { chat: { id: chat, title: chat, held: false } });

  function reader() {
    const asked: IdChat[] = [];
    const read: ReadSnapshot = async (chat) => {
      asked.push(chat);
      return snapshot(chat);
    };

    return { asked, read };
  }

  it("keeps the newest root chats, one at a time, and skips archived chats, side chats and subagents", async () => {
    const store = storage();
    const { asked, read } = reader();
    const rows = [
      row("chat_side", AT, { side: true, parent: "chat_0" }),
      row("chat_child", AT, { parent: "chat_0", status: "running" }),
      row("chat_old", AT, { archived: true }),
      ...Array.from({ length: WARM_CHATS + 2 }, (_, index) => row(`chat_${String(index)}`)),
    ];

    await createTranscriptWarmer({ storage: store, read }).warm(rows);

    expect(asked).toEqual(
      Array.from({ length: WARM_CHATS }, (_, index) => `chat_${String(index)}`),
    );
    expect(readKeptTranscript(store, "chat_0")?.chat.id).toBe("chat_0");
  });

  it("reads a chat again only once its row has changed", async () => {
    const store = storage();
    const { asked, read } = reader();
    const warmer = createTranscriptWarmer({ storage: store, read });

    await warmer.warm([row("chat_a"), row("chat_b")]);
    await warmer.warm([row("chat_a", "2026-12-11T17:00:00.000Z"), row("chat_b")]);

    expect(asked).toEqual(["chat_a", "chat_b", "chat_a"]);
  });

  it("reads nothing again after a relaunch, except a chat that changed or whose transcript is gone", async () => {
    const store = storage();
    const { asked, read } = reader();
    const rows = [row("chat_a"), row("chat_b"), row("chat_c")];
    await createTranscriptWarmer({ storage: store, read }).warm(rows);
    asked.length = 0;
    store.remove("kept:transcript:chat_c");

    await createTranscriptWarmer({ storage: store, read }).warm([
      row("chat_a"),
      row("chat_b", AT, { sequence: "2" }),
      row("chat_c"),
    ]);

    expect(asked).toEqual(["chat_b", "chat_c"]);
  });

  it("leaves a kept chat alone while its agent works, and reads it once the run ends", async () => {
    const store = storage();
    const { asked, read } = reader();
    const warmer = createTranscriptWarmer({ storage: store, read });

    await warmer.warm([row("chat_a")]);
    await warmer.warm([row("chat_a", AT, { sequence: "2", status: "running" })]);
    await warmer.warm([row("chat_a", AT, { sequence: "3", status: "completed" })]);

    expect(asked).toEqual(["chat_a", "chat_a"]);
  });

  it("drops what an earlier list still had to read", async () => {
    const store = storage();
    const asked: IdChat[] = [];
    let release: () => void = () => undefined;
    const read: ReadSnapshot = (chat) => {
      asked.push(chat);
      if (chat !== "chat_a") return Promise.resolve(snapshot(chat));

      return new Promise((resolve) => {
        release = () => resolve(snapshot(chat));
      });
    };
    const warmer = createTranscriptWarmer({ storage: store, read });

    const first = warmer.warm([row("chat_a"), row("chat_b")]);
    const second = warmer.warm([row("chat_c")]);
    release();
    await Promise.all([first, second]);

    expect(asked).toEqual(["chat_a", "chat_c"]);
    expect(readKeptTranscript(store, "chat_a")).toBeUndefined();
  });

  it("reads nothing while the open chat loads, and goes on once it has", async () => {
    const store = storage();
    const asked: IdChat[] = [];
    const cancelled: IdChat[] = [];
    const read: ReadSnapshot = (chat, signal) => {
      asked.push(chat);
      if (chat !== "chat_a") return Promise.resolve(snapshot(chat));

      return new Promise((_, reject) => {
        signal.addEventListener("abort", () => {
          cancelled.push(chat);
          reject(signal.reason);
        });
      });
    };
    const warmer = createTranscriptWarmer({ storage: store, read });

    const first = warmer.warm([row("chat_a"), row("chat_b")]);
    const release = warmer.hold();
    await first;

    expect(cancelled).toEqual(["chat_a"]);
    expect(asked).toEqual(["chat_a"]);

    const held = warmer.warm([row("chat_b"), row("chat_c")]);
    await held;

    expect(asked).toEqual(["chat_a"]);

    release();
    await vi.waitFor(() => expect(readKeptTranscript(store, "chat_c")).toBeDefined());

    expect(asked).toEqual(["chat_a", "chat_b", "chat_c"]);
  });

  it("does not read the chat that is open, which keeps its own transcript", async () => {
    const store = storage();
    const { asked, read } = reader();
    const warmer = createTranscriptWarmer({ storage: store, read });

    const close = warmer.skip("chat_a");
    await warmer.warm([row("chat_a"), row("chat_b")]);
    close();
    await warmer.warm([row("chat_a"), row("chat_b")]);

    expect(asked).toEqual(["chat_b", "chat_a"]);
  });

  it("counts the open chat as loading until its snapshot is as new as its row", () => {
    const shown: FeedState<ChatsChange> = {
      status: "ready",
      data: change([], [], { sequence: "4" }),
    };

    expect(openChatLoading({ status: "loading" }, row("chat_a"))).toBe(true);
    expect(openChatLoading({ status: "idle" }, undefined)).toBe(true);
    expect(openChatLoading(shown, row("chat_a", AT, { sequence: "5" }))).toBe(true);
    expect(openChatLoading(shown, row("chat_a", AT, { sequence: "4" }))).toBe(false);
    expect(openChatLoading(shown, undefined)).toBe(false);
    expect(openChatLoading({ status: "error", message: "gone" }, row("chat_a"))).toBe(false);
  });

  it("does not start again on release once it was stopped", async () => {
    const store = storage();
    const { asked, read } = reader();
    const warmer = createTranscriptWarmer({ storage: store, read });

    const release = warmer.hold();
    await warmer.warm([row("chat_a")]);
    warmer.stop();
    release();
    await warmer.warm([]);

    expect(asked).toEqual([]);
  });
});
