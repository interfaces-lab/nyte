import { describe, expect, it } from "vitest";
import {
  createOffscreenWorkTracker,
  findActiveWorkRow,
} from "../src/chat/message-scroller-state.ts";
import type { TranscriptItem, WorkRow } from "../src/chat/transcript-items.ts";

const active: WorkRow = {
  kind: "work",
  id: "work:entry_1",
  turn: "entry_1",
  startedAt: 2,
  words: { tone: "working", lead: "Editing retry.ts", detail: undefined, note: undefined },
};
const item: TranscriptItem = { row: active, messageId: active.id, afterWork: false };
const waiting: TranscriptItem = {
  messageId: "later",
  row: { kind: "marker", id: "later", text: "Waiting" },
  afterWork: true,
};

describe("activity above the composer", () => {
  it("uses only the running turn, including when a queue follows it", () => {
    expect(findActiveWorkRow([item, waiting], active.turn)).toBe(active);
    expect(findActiveWorkRow([item], "entry_2")).toBeUndefined();
    expect(findActiveWorkRow([item], undefined)).toBeUndefined();
    for (const tone of ["stale", "failed", "stopped", "done", "needsYou"] as const) {
      const row = { ...active, words: { ...active.words, tone } };
      expect(findActiveWorkRow([{ ...item, row }], active.turn)).toBeUndefined();
    }
  });

  it("waits for visibility, follows label changes offscreen and clears when visible again", () => {
    const tracker = createOffscreenWorkTracker();
    const labels: (string | undefined)[] = [];
    const stop = tracker.subscribe(() => labels.push(tracker.read()?.words.lead));
    tracker.track(active);
    expect(tracker.read()).toBeUndefined();
    tracker.setVisibleItems({ viewableItems: [{ key: active.id }] });
    expect(labels).toEqual([]);
    tracker.setVisibleItems({ viewableItems: [{ key: "work:entry_0" }] });
    tracker.setVisibleItems({ viewableItems: [] });
    const retry = {
      ...active,
      words: { ...active.words, tone: "retrying" as const, lead: "Retrying" },
    };
    tracker.track(retry);
    tracker.setVisibleItems({ viewableItems: [{ key: active.id }] });
    expect(labels).toEqual(["Editing retry.ts", "Retrying", undefined]);
    stop();
  });

  it("drops stale visibility on a return to the end or a settled run", () => {
    const tracker = createOffscreenWorkTracker();
    tracker.track(active);
    tracker.setVisibleItems({ viewableItems: [] });
    expect(tracker.read()).toBe(active);
    tracker.track(undefined);
    expect(tracker.read()).toBeUndefined();
    tracker.track(active);
    expect(tracker.read()).toBeUndefined();
  });
});
