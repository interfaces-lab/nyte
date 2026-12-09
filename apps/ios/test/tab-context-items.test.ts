import { describe, expect, it } from "vitest";
import { prioritizeContextItems, TAB_CONTEXT_LIMIT } from "../src/inbox/tab-context-rank.ts";

describe("prioritizeContextItems", () => {
  it("caps results at 5 and surfaces active states ahead of finished and idle ones", () => {
    const ordered = prioritizeContextItems([
      { id: "done-newest", state: "finished", active: false, lastActivityAt: 1000 },
      { id: "done-2", state: "finished", active: false, lastActivityAt: 900 },
      { id: "working-1", state: "working", active: true, lastActivityAt: 400 },
      { id: "needs-you", state: "needsYou", active: true, lastActivityAt: 300 },
      { id: "done-3", state: "finished", active: false, lastActivityAt: 800 },
      { id: "done-4", state: "finished", active: false, lastActivityAt: 700 },
      { id: "done-5", state: "finished", active: false, lastActivityAt: 600 },
    ]);

    expect(ordered).toHaveLength(TAB_CONTEXT_LIMIT);
    expect(ordered.map((entry) => entry.id)).toEqual([
      "needs-you",
      "working-1",
      "done-newest",
      "done-2",
      "done-3",
    ]);
  });

  it("orders active items by urgency then recency", () => {
    const ordered = prioritizeContextItems([
      { id: "retrying", state: "retrying", active: true, lastActivityAt: 999 },
      { id: "failed", state: "failed", active: true, lastActivityAt: 500 },
      { id: "working-old", state: "working", active: true, lastActivityAt: 200 },
      { id: "working-new", state: "working", active: true, lastActivityAt: 800 },
    ]);

    expect(ordered.map((entry) => entry.id)).toEqual([
      "failed",
      "working-new",
      "working-old",
      "retrying",
    ]);
  });
});
