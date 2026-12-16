import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ChatsChange,
  ChatsRow,
  ChatsRunView,
  ChatsStep,
  ChatsTurn,
} from "@nyte-ai/sdk/server";
import { transcriptTurns } from "@nyte-ai/sdk/view";
import {
  keptTranscript,
  readKeptTranscript,
  sameSettledSnapshot,
  writeKeptTranscript,
} from "../src/chat/kept-transcript.ts";
import { createTranscriptItems } from "../src/chat/transcript-items.ts";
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
    live: { run: "run_2", items: [{ id: "live_1", kind: "text", text: "Half a sen" }] },
  });

  it("leaves out what was still streaming, keeps each turn's steps, and reads back as it was written", () => {
    const kept = keptTranscript({ snapshot: working });
    const store = storage();

    expect(kept).toStrictEqual({ snapshot: change(turns, runs) });
    expect(writeKeptTranscript(store, "chat_1", kept)).toBe(true);
    expect(readKeptTranscript(store, "chat_1")).toEqual({ snapshot: change(turns, runs) });
  });

  it("keeps only the newest whole turns, steps counted, that fit, with no earlier page", () => {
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
    const kept = keptTranscript({ snapshot, maxBytes: 20_000 });
    const count = kept.snapshot.turns.length;

    expect(count).toBeGreaterThan(5);
    expect(count).toBeLessThan(40);
    expect(kept.snapshot.turns).toEqual(long.slice(40 - count));
    expect(kept.snapshot.earlier).toBeUndefined();
    expect(JSON.stringify(kept).length).toBeLessThan(20_000);
  });

  it("keeps the earlier page when every turn fits", () => {
    const snapshot = change(turns, runs, { earlier: "entry_older" });
    const store = storage();
    const kept = keptTranscript({ snapshot });

    expect(kept).toStrictEqual({ snapshot });
    expect(writeKeptTranscript(store, "chat_1", kept)).toBe(true);
    expect(readKeptTranscript(store, "chat_1")).toEqual({ snapshot });
  });

  it("treats snapshots differing only in live as identical settled state", () => {
    const base = change(turns, runs);
    const streaming = {
      ...base,
      live: { run: "run_2", items: [{ id: "live_1", kind: "text" as const, text: "More text" }] },
    };
    const updatedTurns = { ...base, turns: [...base.turns] };

    expect(sameSettledSnapshot(base, streaming)).toBe(true);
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
  const kept = keptTranscript({ snapshot });

  function workRow(fresh: boolean) {
    const views = transcriptTurns({
      turns: kept.snapshot.turns,
      runs: kept.snapshot.runs,
      work: new Map(
        kept.snapshot.turns.map((one) => [
          one.id,
          { status: "ready" as const, data: { steps: one.steps } },
        ]),
      ),
      live: kept.snapshot.live,
    });
    const items = createTranscriptItems()({
      turns: views,
      inbox: [],
      held: false,
      unsent: [],
      parent: undefined,
      earlier: false,
      unread: undefined,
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
  const row = (id: string): ChatsRow => ({
    id,
    title: id,
    created_at: AT,
    updated_at: AT,
    sequence: "1",
  });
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

  it("has nothing to show before the server ever sent a list", () => {
    expect(readKeptChats(storage(), 50)).toBeUndefined();
  });
});
