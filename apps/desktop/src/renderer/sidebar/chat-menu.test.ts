import type { ChatsRow } from "@nyte-ai/sdk/server";
import { expect, test } from "vitest";
import { chatMenu } from "./chat-menu.tsx";

test("a chat's menu follows its row, and forks only a chat that rests", () => {
  const row: ChatsRow = {
    id: "chat_1",
    title: "Fix the composer",
    folder: "/work/nyte",
    created_at: "2026-12-11T10:00:00Z",
    updated_at: "2026-12-11T14:00:00Z",
    sequence: "1",
    status: "completed",
  };

  expect(chatMenu(row, "done")).toEqual({
    id: "chat_1",
    pinned: false,
    pinnable: true,
    forkable: true,
    archived: false,
    folder: "/work/nyte",
  });
  expect(chatMenu(row, "waiting").forkable).toBe(false);
});
