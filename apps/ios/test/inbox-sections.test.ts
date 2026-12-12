import { describe, expect, it } from "vitest";
import { groupByDay } from "../src/inbox/inbox-sections.ts";

const NOW = new Date(2026, 4, 14, 15, 30).getTime();

function chat(id: string, at: Date, pinned = false) {
  return { id, pinned, updated_at: at.toISOString() };
}

describe("groupByDay", () => {
  it("splits chats by local day, newest first, and leaves out empty sections", () => {
    const groups = groupByDay(
      [
        chat("last-month", new Date(2026, 3, 2, 9)),
        chat("this-morning", new Date(2026, 4, 14, 8)),
        chat("just-now", new Date(2026, 4, 14, 15, 29)),
        chat("late-yesterday", new Date(2026, 4, 13, 23, 59)),
        chat("monday", new Date(2026, 4, 11, 12)),
      ],
      NOW,
    );

    expect(groups.map((group) => [group.section, group.items.map((item) => item.id)])).toEqual([
      ["today", ["just-now", "this-morning"]],
      ["yesterday", ["late-yesterday"]],
      ["week", ["monday"]],
      ["earlier", ["last-month"]],
    ]);
  });

  it("puts a pinned chat in Pinned whatever day it was last active", () => {
    const groups = groupByDay(
      [chat("old-pin", new Date(2026, 0, 3), true), chat("today", new Date(2026, 4, 14, 9))],
      NOW,
    );

    expect(groups.map((group) => group.section)).toEqual(["pinned", "today"]);
  });

  it("counts six days back as this week and the seventh as earlier", () => {
    const groups = groupByDay(
      [
        chat("six-days", new Date(2026, 4, 8, 0, 0)),
        chat("seven-days", new Date(2026, 4, 7, 23, 59)),
      ],
      NOW,
    );

    expect(groups.map((group) => [group.section, group.items.map((item) => item.id)])).toEqual([
      ["week", ["six-days"]],
      ["earlier", ["seven-days"]],
    ]);
  });
});
