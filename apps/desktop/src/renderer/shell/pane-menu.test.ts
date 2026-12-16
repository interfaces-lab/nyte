import { expect, test } from "vitest";
import type { ChatsRow } from "@nyte-ai/sdk/server";
import { paneMenu } from "./chat-layout.ts";

test("a pane's title offers its chat's actions, and nothing for a New Chat", () => {
  const row: ChatsRow = {
    id: "chat_1",
    title: "Fix the composer",
    folder: "/work/nyte",
    created_at: "2026-12-11T10:00:00Z",
    updated_at: "2026-12-11T14:00:00Z",
    sequence: "1",
    status: "completed",
  };

  expect(paneMenu(row)).toEqual({
    id: "chat_1",
    pinned: false,
    pinnable: true,
    forkable: true,
    folder: "/work/nyte",
  });
  expect(paneMenu(row, new Set(["chat_1"]))?.forkable).toBe(false);
  expect(paneMenu(undefined)).toBeUndefined();
});
