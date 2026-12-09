import { describe, expect, it } from "vitest";
import { groupByDay, groupByWorkspace, groupWithPinned } from "../src/inbox/inbox-sections.ts";

const NOW = new Date(2026, 4, 14, 15, 30).getTime();

function chat(id: string, at: Date, pinned = false) {
  return { id, pinned, lastActivityAt: at.getTime() };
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

function placed(id: string, workspace: string, minutesAgo: number, pinned = false) {
  return { id, workspace, pinned, lastActivityAt: NOW - minutesAgo * 60_000 };
}

describe("groupByWorkspace", () => {
  it("orders workspaces by their newest chat and chats newest first", () => {
    const groups = groupByWorkspace([
      placed("web-old", "web", 120),
      placed("nyte-new", "nyte", 1),
      placed("server", "server", 14),
      placed("nyte-old", "nyte", 300),
      placed("nyte-mid", "nyte", 18),
    ]);

    expect(groups.map((group) => [group.workspace, group.items.map((item) => item.id)])).toEqual([
      ["nyte", ["nyte-new", "nyte-mid", "nyte-old"]],
      ["server", ["server"]],
      ["web", ["web-old"]],
    ]);
  });

  it("keeps a pinned chat in recency order inside its workspace", () => {
    const groups = groupByWorkspace([
      placed("nyte-new", "nyte", 5),
      placed("nyte-pin", "nyte", 9000, true),
      placed("nyte-mid", "nyte", 60),
    ]);

    expect(groups.map((group) => group.items.map((item) => item.id))).toEqual([
      ["nyte-new", "nyte-mid", "nyte-pin"],
    ]);
  });
});

describe("groupWithPinned", () => {
  it("groups worktree chats under their project without changing their workspace", () => {
    const main = placed("main", "nyte", 30);
    const worktree = placed("worktree", "nyte-copy", 1);
    const pin = placed("pin", "nyte-copy", 10, true);
    const other = placed("other", "other", 20);
    const { pinned, workspaces } = groupWithPinned([main, worktree, pin, other], {
      resolveWorkspace: (session) =>
        session.workspace === "nyte-copy" ? "nyte" : session.workspace,
    });

    expect(pinned).toEqual([pin]);
    expect(
      workspaces.map((group) => [group.workspace, group.items.map((item) => item.id)]),
    ).toEqual([
      ["nyte", ["worktree", "main"]],
      ["other", ["other"]],
    ]);
    expect(workspaces[0]?.items[0]).toBe(worktree);
    expect(worktree.workspace).toBe("nyte-copy");
    expect(pin.workspace).toBe("nyte-copy");
  });

  it("lists pinned chats newest first and leaves them out of their workspaces", () => {
    const { pinned, workspaces } = groupWithPinned([
      placed("server-new", "server", 1),
      placed("nyte-pin-old", "nyte", 9000, true),
      placed("nyte-new", "nyte", 5),
      placed("web-pin", "web", 3, true),
      placed("nyte-old", "nyte", 400),
    ]);

    expect(pinned.map((item) => item.id)).toEqual(["web-pin", "nyte-pin-old"]);
    expect(
      workspaces.map((group) => [group.workspace, group.items.map((item) => item.id)]),
    ).toEqual([
      ["server", ["server-new"]],
      ["nyte", ["nyte-new", "nyte-old"]],
    ]);
  });

  it("orders workspaces by their newest chat that isn't pinned", () => {
    const { workspaces } = groupWithPinned([
      placed("nyte-pin", "nyte", 1, true),
      placed("server", "server", 10),
      placed("nyte", "nyte", 20),
    ]);

    expect(workspaces.map((group) => group.workspace)).toEqual(["server", "nyte"]);
  });
});
