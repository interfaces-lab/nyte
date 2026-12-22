import type { ChatsRow, IdChat, SettingsSetting } from "../../src/server/client.ts";
import { expect, test } from "vitest";
import {
  chatStatus,
  findWorkspace,
  groupByWorkspace,
  listChats,
  localSessions,
  sessionPage,
  sessionsForView,
  settleAfter,
} from "../../src/view/session-view.ts";
import type { ChatMarks } from "../../src/view/session-view.ts";
import { DEFAULT_SESSION_VIEW } from "../../src/view/session-settings.ts";
import type { SessionViewSettings } from "../../src/view/session-settings.ts";

test("a page shows the open chat past the fold and Show More reveals the rows after it", () => {
  expect(sessionPage(20, 5, 0, -1)).toEqual({ visible: 5, next: 8, revealed: 8 });
  expect(sessionPage(20, 5, 0, 2)).toEqual({ visible: 5, next: 8, revealed: 8 });

  const raised = sessionPage(20, 5, 0, 11);
  expect(raised).toEqual({ visible: 12, next: 8, revealed: 15 });
  expect(sessionPage(20, 5, raised.revealed, -1)).toEqual({ visible: 20, next: 0, revealed: 23 });
  expect(sessionPage(6, 5, 0, -1), "a lone leftover row is shown").toMatchObject({
    visible: 6,
    next: 0,
  });
});

const NOW = Date.UTC(2026, 4, 15, 14, 0, 0);
const HOUR = 60 * 60_000;

function chat(id: IdChat, ageHours: number, overrides: Partial<ChatsRow> = {}): ChatsRow {
  const at = new Date(NOW - ageHours * HOUR).toISOString();
  return { id, title: id, created_at: at, updated_at: at, sequence: "1", ...overrides };
}

const marks: ChatMarks = (row) =>
  row.status === "running"
    ? "working"
    : row.status === "failed"
      ? "failed"
      : (row.waiting ?? 0) > 0
        ? "waiting"
        : "done";

const settling = { now: NOW, after: 7 * 24 * HOUR };

test("the flat list puts pinned chats first, leaves out subagents and archived chats, and filters by status", () => {
  const rows = [
    chat("c_new", 1),
    chat("c_unread", 2, { unread: true }),
    chat("c_work", 3, { status: "running" }),
    chat("c_pinned", 30, { pinned: true }),
    chat("c_archived", 4, { archived: true }),
    chat("c_sub", 1, { parent: "c_new" }),
  ];
  const groups = groupByWorkspace(rows, []);
  const ids = (view: SessionViewSettings): readonly string[] =>
    listChats({ groups, view, settling, chats: marks }).map(({ session }) => session.id);

  expect(ids(DEFAULT_SESSION_VIEW)).toEqual(["c_pinned", "c_new", "c_unread", "c_work"]);
  expect(ids({ ...DEFAULT_SESSION_VIEW, statuses: ["needs-you"] })).toEqual(["c_unread"]);
  expect(ids({ ...DEFAULT_SESSION_VIEW, statuses: ["working"] })).toEqual(["c_work"]);
  expect(ids({ ...DEFAULT_SESSION_VIEW, archived: true })).toEqual(["c_archived"]);
  expect(ids({ ...DEFAULT_SESSION_VIEW, environments: ["cloud"] })).toEqual([]);
});

test("a chat needs you until it is answered or read, and a stopped one until it is settled or quiet for long enough", () => {
  const status = (ageHours: number, overrides: Partial<ChatsRow>, after = settling.after) =>
    chatStatus(chat("c_1", ageHours, overrides), marks, { now: NOW, after });
  const days = (count: number): number => count * 24;

  expect(status(1, { waiting: 1 })).toBe("needs-you");
  expect(status(1, { unread: true })).toBe("needs-you");
  expect(status(1, {})).toBe("settled");
  expect(status(1, { status: "running", unread: true })).toBe("working");
  expect(status(1, { status: "failed", unread: true })).toBe("stopped");
  expect(status(1, { status: "stopped" })).toBe("stopped");
  expect(status(1, { status: "failed", settled: true })).toBe("settled");

  expect(status(days(5), { status: "failed" })).toBe("stopped");
  expect(status(days(7), { status: "failed" })).toBe("settled");
  expect(status(days(5), { status: "stopped" }, 3 * 24 * HOUR)).toBe("settled");
  expect(status(days(400), { status: "failed" }, Infinity)).toBe("stopped");
  expect(status(days(400), { unread: true }), "an unread reply never settles by age").toBe(
    "needs-you",
  );
  expect(status(days(400), { waiting: 1 }), "nor does a question").toBe("needs-you");
});

test("the settle setting reads as days, and never settles while it says never or is unread", () => {
  const setting = (value: string | undefined): SettingsSetting => ({
    id: "chats.settle_after",
    title: "Settle stopped chats after",
    type: "choice",
    source: "server",
    default: "7",
    ...(value === undefined ? {} : { value }),
  });

  expect(settleAfter([setting("3")])).toBe(3 * 24 * HOUR);
  expect(settleAfter([setting(undefined)])).toBe(7 * 24 * HOUR);
  expect(settleAfter([setting("never")])).toBe(Infinity);
  expect(settleAfter([])).toBe(Infinity);
});

test("chats sort by when they changed and group by day", () => {
  const rows = [
    chat("c_old", 24 * 40),
    chat("c_today", 1, { created_at: new Date(NOW - 24 * 50 * HOUR).toISOString() }),
    chat("c_week", 24 * 3),
  ];
  const groups = sessionsForView(
    rows,
    { ...DEFAULT_SESSION_VIEW, grouping: "updated", sort: "updated" },
    "local",
    settling,
    marks,
  );

  expect(groups.map((group) => [group.label, group.sessions.map((row) => row.id)])).toEqual([
    ["Today", ["c_today"]],
    ["Last 7 Days", ["c_week"]],
    ["Older", ["c_old"]],
  ]);
});

test("a chat belongs to the workspace at its folder or the nearest one above it", () => {
  const workspaces = [
    { id: "ws_repo", path: "/dev/nyte" },
    { id: "ws_apps", path: "/dev/nyte/apps" },
  ];

  expect(findWorkspace("/dev/nyte/apps/desktop", workspaces)?.id).toBe("ws_apps");
  expect(findWorkspace("/dev/nyte", workspaces)?.id).toBe("ws_repo");
  expect(findWorkspace("/dev/nyte-other", workspaces)).toBeUndefined();

  const groups = groupByWorkspace(
    [chat("c_1", 1, { folder: "/dev/nyte/server" }), chat("c_2", 1, { folder: "/tmp" })],
    workspaces,
  );
  expect(localSessions(groups, "ws_repo")?.map((row) => row.id)).toEqual(["c_1"]);
  expect(localSessions(groups, null)?.map((row) => row.id)).toEqual(["c_2"]);

  const worktree = chat("c_3", 1, { folder: "/data/worktrees/c_3/nyte", project: "/dev/nyte" });
  expect(localSessions(groupByWorkspace([worktree], workspaces), "ws_repo")).toEqual([worktree]);
});
