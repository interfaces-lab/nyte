import type { ActivityRecord, ChatsRow } from "@nyte-ai/sdk/server";
import { expect, test } from "vitest";
import { LISTED_CHATS, menuChats } from "./host-menu.ts";

const NOW = Date.parse("2026-01-01T12:00:00Z");

function row(id: string, fields: Partial<ChatsRow> = {}): ChatsRow {
  return {
    id,
    title: `Chat ${id}`,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    sequence: "1",
    ...fields,
  };
}

function minutesAgo(minutes: number): string {
  return new Date(NOW - minutes * 60_000).toISOString();
}

const asks = (chat: string): ActivityRecord => ({
  id: `ask-${chat}`,
  app: "nyte",
  state: "blocked",
  chat,
});

test("lists the chats waiting on the person first, then running ones, newest run first", () => {
  const rows = [
    row("old", { status: "running", started_at: minutesAgo(90) }),
    row("idle", { status: "completed" }),
    row("new", { status: "running", started_at: minutesAgo(3) }),
    row("asking", { status: "running", started_at: minutesAgo(200) }),
    row("child", { status: "running", parent: "old", started_at: minutesAgo(1) }),
  ];

  expect(menuChats(rows, [asks("asking")], NOW)).toEqual({
    listed: [
      { id: "asking", title: "Chat asking", detail: "Waiting for you" },
      { id: "new", title: "Chat new", detail: "Working for 3 min" },
      { id: "old", title: "Chat old", detail: "Working for 1 hr" },
    ],
    more: 0,
  });
});

test("lists a chat whose run is queued or not responding, as the sidebar does", () => {
  const rows = [
    row("queued", { status: "queued", started_at: minutesAgo(1) }),
    row("unresponsive", { status: "unresponsive", started_at: minutesAgo(2) }),
    row("failed", { status: "failed", started_at: minutesAgo(3) }),
  ];

  expect(menuChats(rows, [], NOW).listed.map((chat) => chat.id)).toEqual([
    "queued",
    "unresponsive",
  ]);
});

test("folds the chats past the listed few into a count", () => {
  const rows = Array.from({ length: LISTED_CHATS + 2 }, (_, index) =>
    row(String(index), { status: "running", started_at: minutesAgo(index) }),
  );
  const chats = menuChats(rows, [], NOW);

  expect(chats.listed).toHaveLength(LISTED_CHATS);
  expect(chats.more).toBe(2);
  expect(chats.listed[0]?.detail).toBe("Working");
});
