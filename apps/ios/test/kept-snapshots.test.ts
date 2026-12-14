import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FeedState } from "@nyte-ai/sdk/react";
import { schemaHash } from "@nyte-ai/sdk/server";
import type {
  ChatsChange,
  ChatsRow,
  ChatsRunView,
  ChatsStep,
  ChatsTurn,
  ChatsWorkChange,
} from "@nyte-ai/sdk/server";
import { transcriptTurns } from "@nyte-ai/sdk/view";
import {
  KEPT_TRANSCRIPTS,
  keptTranscript,
  keptTranscriptChats,
  readKeptTranscript,
  withKeptWork,
  writeKeptTranscript,
} from "../src/chat/kept-transcript.ts";
import type { KeptTranscript } from "../src/chat/kept-transcript.ts";
import { createTranscriptItems } from "../src/chat/transcript-items.ts";
import { readKeptChats, writeKeptChats } from "../src/inbox/kept-chats.ts";
import { feedSchemaHash } from "../src/store/feed-schemas.gen.ts";
import { debounced, keptGroup } from "../src/store/kept.ts";
import type { KeptStorage } from "../src/store/kept.ts";

const AT = "2026-12-11T16:58:01.000Z";

interface FakeStorage extends KeptStorage {
  readonly entries: Map<string, string>;
  readonly writes: string[];
}

function storage(): FakeStorage {
  const entries = new Map<string, string>();
  const writes: string[] = [];

  return {
    entries,
    writes,
    getString: (key) => entries.get(key),
    set(key, value) {
      writes.push(key);
      entries.set(key, value);
    },
    remove: (key) => entries.delete(key),
    getAllKeys: () => [...entries.keys()],
  };
}

function turn(id: string, run: string, extra: Partial<ChatsTurn> = {}): ChatsTurn {
  return { id, run, created_at: AT, sequence: "1", text: `prompt ${id}`, work: {}, ...extra };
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

function ready(data: ChatsWorkChange): FeedState<ChatsWorkChange> {
  return { status: "ready", data };
}

const LOADING: FeedState<ChatsWorkChange> = { status: "loading" };

describe("a kept group", () => {
  const group = (version = "1") =>
    keptGroup<string>({
      name: "test",
      version,
      limit: 3,
      maxBytes: 200,
      decode: (value) => (typeof value === "string" ? value : undefined),
    });

  it("keeps the most recently written entries and drops the oldest past its limit", () => {
    const kept = group();
    const store = storage();

    for (const id of ["a", "b", "c", "d"]) kept.write(store, id, { savedAt: 1, value: id });

    expect(kept.ids(store)).toEqual(["d", "c", "b"]);
    expect(kept.read(store, "a")).toBeUndefined();
    expect(store.entries.has("kept:test:a")).toBe(false);

    kept.write(store, "b", { savedAt: 2, value: "b again" });
    kept.write(store, "e", { savedAt: 2, value: "e" });

    expect(kept.ids(store)).toEqual(["e", "b", "d"]);
    expect(kept.read(store, "b")?.value).toBe("b again");
  });

  it("refuses an entry over its byte cap and forgets the one it replaces", () => {
    const kept = group();
    const store = storage();

    expect(kept.write(store, "a", { savedAt: 1, value: "small" })).toBe(true);
    expect(kept.write(store, "a", { savedAt: 2, value: "x".repeat(300) })).toBe(false);
    expect(kept.read(store, "a")).toBeUndefined();
    expect(kept.ids(store)).toEqual([]);
  });

  it("counts bytes, not characters", () => {
    const kept = group();
    const store = storage();

    expect(kept.write(store, "a", { savedAt: 1, value: "é".repeat(90) })).toBe(false);
    expect(kept.write(store, "a", { savedAt: 1, value: "e".repeat(90) })).toBe(true);
  });

  it("drops every entry written under another version", () => {
    const store = storage();
    group("1").write(store, "a", { savedAt: 1, value: "old" });
    store.set("unrelated", "stays");

    const next = group("2");

    expect(next.read(store, "a")).toBeUndefined();
    expect([...store.entries.keys()]).toEqual(["unrelated"]);
  });

  it("deletes an entry that no longer parses or decodes", () => {
    const kept = group();
    const store = storage();
    kept.write(store, "a", { savedAt: 1, value: "a" });
    kept.write(store, "b", { savedAt: 1, value: "b" });
    store.set("kept:test:a", "{not json");
    store.set("kept:test:b", JSON.stringify({ v: "1", savedAt: 1, value: 42 }));

    expect(kept.read(store, "a")).toBeUndefined();
    expect(kept.read(store, "b")).toBeUndefined();
    expect(store.entries.has("kept:test:a")).toBe(false);
    expect(store.entries.has("kept:test:b")).toBe(false);
    expect(kept.ids(store)).toEqual([]);
  });

  it("doesn't write an entry again when it is unchanged", () => {
    const kept = group();
    const store = storage();
    kept.write(store, "a", { savedAt: 1, value: "a" });
    const before = store.writes.filter((key) => key === "kept:test:a").length;

    kept.write(store, "a", { savedAt: 1, value: "a" });

    expect(store.writes.filter((key) => key === "kept:test:a").length).toBe(before);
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
  const working = change(
    [turn("entry_1", "run_1"), turn("entry_2", "run_2")],
    [run("run_1", "completed"), run("run_2", "running")],
    { live: { run: "run_2", items: [{ id: "live_1", kind: "text", text: "Half a sen" }] } },
  );
  const work = new Map([
    ["entry_1", ready({ steps: [step("s1", "entry_1", "Read the logs")] })],
    [
      "entry_2",
      ready({
        steps: [step("s2", "entry_2", "Try the fix")],
        live: { run: "run_2", items: [{ id: "live_2", kind: "thinking", text: "Hmm" }] },
      }),
    ],
  ]);

  it("leaves out what was still streaming and reads back as it was written", () => {
    const kept = keptTranscript({ snapshot: working, work });
    const store = storage();

    expect(kept.snapshot.live).toBeUndefined();
    expect(kept.work.map((one) => one.data.live)).toEqual([undefined, undefined]);
    expect(writeKeptTranscript(store, "chat_1", kept)).toBe(true);
    expect(readKeptTranscript(store, "chat_1")).toEqual(kept);
  });

  it("keeps only the newest turns that fit, with no earlier page", () => {
    const turns = Array.from({ length: 40 }, (_, index) =>
      turn(`entry_${String(index)}`, `run_${String(index)}`, { text: "x".repeat(1000) }),
    );
    const snapshot = change(
      turns,
      turns.map((one) => run(one.run, "completed")),
      { earlier: "entry_older" },
    );
    const kept = keptTranscript({ snapshot, work: new Map(), maxBytes: 20_000 });

    expect(kept.snapshot.turns.length).toBeGreaterThan(5);
    expect(kept.snapshot.turns.length).toBeLessThan(40);
    expect(kept.snapshot.turns.at(-1)?.id).toBe("entry_39");
    expect(kept.snapshot.earlier).toBeUndefined();
    expect(JSON.stringify(kept).length).toBeLessThan(20_000);

    const whole = keptTranscript({ snapshot, work: new Map() });
    expect(whole.snapshot.turns).toHaveLength(40);
    expect(whole.snapshot.earlier).toBe("entry_older");
  });

  it("keeps the transcripts of the twenty chats kept last", () => {
    const store = storage();
    const kept = keptTranscript({ snapshot: working, work });

    for (let index = 0; index <= KEPT_TRANSCRIPTS; index += 1) {
      writeKeptTranscript(store, `chat_${String(index)}`, kept);
    }

    expect(keptTranscriptChats(store)).toHaveLength(KEPT_TRANSCRIPTS);
    expect(readKeptTranscript(store, "chat_0")).toBeUndefined();
    expect(readKeptTranscript(store, `chat_${String(KEPT_TRANSCRIPTS)}`)).toEqual(kept);
  });

  it("is dropped when its snapshot no longer has the server's shape", () => {
    const store = storage();
    writeKeptTranscript(store, "chat_1", keptTranscript({ snapshot: working, work }));
    const key = "kept:transcript:chat_1";
    const stored: unknown = JSON.parse(store.entries.get(key) ?? "");
    const broken = JSON.stringify(stored).replace('"read_through":"3"', '"read_through":3');
    store.set(key, broken);

    expect(readKeptTranscript(store, "chat_1")).toBeUndefined();
    expect(store.entries.has(key)).toBe(false);
  });

  it("is written under the API schema it was parsed against", () => {
    expect(feedSchemaHash).toBe(schemaHash);
  });
});

describe("kept steps under the server's", () => {
  const kept: KeptTranscript = {
    snapshot: change([turn("entry_1", "run_1")], [run("run_1", "completed")]),
    work: [{ turn: "entry_1", data: { steps: [step("s1", "entry_1", "kept")] } }],
  };

  it("draws kept steps for a turn the server hasn't read yet", () => {
    const merged = withKeptWork(new Map([["entry_1", LOADING]]), kept);

    expect(merged.kept).toBe(true);
    expect(merged.work.get("entry_1")).toEqual({
      status: "ready",
      data: { steps: [step("s1", "entry_1", "kept")] },
    });
  });

  it("replaces them turn by turn as the server's arrive", () => {
    const live = ready({ steps: [step("s1", "entry_1", "live")] });
    const failed: FeedState<ChatsWorkChange> = { status: "error", message: "gone" };

    const merged = withKeptWork(
      new Map([
        ["entry_1", live],
        ["entry_2", LOADING],
      ]),
      kept,
    );
    expect(merged.kept).toBe(false);
    expect(merged.work.get("entry_1")).toBe(live);
    expect(merged.work.get("entry_2")).toBe(LOADING);

    expect(withKeptWork(new Map([["entry_1", failed]]), kept).work.get("entry_1")).toBe(failed);
  });

  it("leaves the server's steps alone without a kept transcript", () => {
    const live = new Map([["entry_1", LOADING]]);

    expect(withKeptWork(live, undefined)).toEqual({ work: live, kept: false });
  });
});

describe("a kept working turn", () => {
  const snapshot = change(
    [turn("entry_1", "run_1")],
    [{ ...run("run_1", "running"), retry: { attempt: 2, until: AT, reason: "overloaded" } }],
  );
  const kept = keptTranscript({
    snapshot,
    work: new Map([["entry_1", ready({ steps: [step("s1", "entry_1", "Thinking")] })]]),
  });

  function workRow(fresh: boolean) {
    const views = transcriptTurns({
      turns: kept.snapshot.turns,
      runs: kept.snapshot.runs,
      work: withKeptWork(new Map([["entry_1", LOADING]]), kept).work,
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
