import { describe, expect, it } from "vitest";
import { createMessageHeights, heightScope, matchingHeights } from "../src/chat/message-heights.ts";
import type { MeasuredItem } from "../src/chat/message-heights.ts";
import { INITIAL_SCROLL_AWAY, reduceScrollAway } from "../src/chat/message-scroller-state.ts";
import type { KeyValue } from "../src/store/saved.ts";

function reopen(data: Map<string, string>): KeyValue {
  return {
    getString: (key) => data.get(key),
    set(key, value) {
      data.set(key, value);
    },
    remove: (key) => data.delete(key),
  };
}

const scope = heightScope("a", undefined, 420, 1, "system");

function answer(id: string, text = "Sample message", streaming = false): MeasuredItem {
  return { messageId: id, row: { kind: "answer", id, text, streaming }, afterWork: false };
}

describe("transcript measurement history", () => {
  it("restores only matching settled messages after prepending history and reopening", () => {
    const cache = createMessageHeights();
    const data = new Map<string, string>();
    cache.remember(scope, answer("a"), 54);
    cache.remember(scope, answer("b"), 62);
    cache.remember(scope, answer("a"), 81.5);
    cache.remember(scope, answer("streaming", "Busy", true), 32);
    cache.save(reopen(data), scope);
    const rows = [
      answer("older"),
      answer("a"),
      answer("b", "Changed answer"),
      answer("streaming", "Busy"),
    ];
    expect(matchingHeights(reopen(data), scope, rows)).toEqual([
      expect.objectContaining({ key: "a", height: 81.5 }),
    ]);
    expect(Array.from(data.values()).join()).not.toContain("Sample message");
    expect(
      matchingHeights(reopen(data), scope, [
        { ...answer("a"), afterWork: true },
        answer("a", "Sample message", true),
      ]),
    ).toEqual([]);
  });

  it("invalidates an estimate when a completed answer gains an activity action", () => {
    const cache = createMessageHeights();
    const storage = reopen(new Map());
    const item = answer("a");
    cache.remember(scope, item, 68);
    cache.save(storage, scope);
    const revised: MeasuredItem = {
      ...item,
      row: { kind: "answer", id: "a", text: "Sample message", streaming: false, activity: "run:a" },
    };
    expect(matchingHeights(storage, scope, [revised])).toEqual([]);
  });

  it("isolates host, session, head, column width, font and Dynamic Type", () => {
    const cache = createMessageHeights();
    const storage = reopen(new Map());
    cache.remember(scope, answer("a"), 90);
    cache.save(storage, scope);
    expect(matchingHeights(reopen(new Map()), scope, [answer("a")])).toEqual([]);
    for (const other of [
      heightScope("b", undefined, 420, 1, "system"),
      heightScope("a", "other", 420, 1, "system"),
      heightScope("a", undefined, 380, 1, "system"),
      heightScope("a", undefined, 420, 1.2, "system"),
      heightScope("a", undefined, 420, 1, "monospaced"),
    ]) {
      expect(matchingHeights(storage, other, [answer("a")])).toEqual([]);
    }
  });

  it("rejects corrupt data and caps rows and conversations", () => {
    const data = new Map([["chat-heights", "{bad"]]);
    const storage = reopen(data);
    const cache = createMessageHeights();
    const rows = Array.from({ length: 28 }, (_, i) => answer(String(i)));
    expect(matchingHeights(storage, scope, rows)).toEqual([]);
    for (const row of rows) cache.remember(scope, row, 58);
    cache.remember(scope, answer("bad"), Number.NaN);
    cache.save(storage, scope);
    expect(matchingHeights(reopen(data), scope, rows).map((entry) => entry.key)).toEqual(
      rows.slice(-20).map((row) => row.messageId),
    );
    for (let n = 0; n < 30; n++) {
      cache.remember(String(n), answer("test"), 64);
      cache.save(storage, String(n));
    }
    expect(matchingHeights(reopen(data), scope, rows)).toEqual([]);
    expect(matchingHeights(reopen(data), "29", [answer("test")])).toHaveLength(1);
  });
});

it("keeps a reader away through size changes until they scroll back or reach the end", () => {
  const away = { ...INITIAL_SCROLL_AWAY, away: true };
  const near = { kind: "scroll", fromEnd: 29, threshold: 44 } as const;
  expect(reduceScrollAway(away, near)).toBe(away);
  expect(reduceScrollAway({ ...away, dragging: true }, near).away).toBe(false);
  expect(reduceScrollAway(away, { ...near, fromEnd: 0.4 }).away).toBe(false);
});
