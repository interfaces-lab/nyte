// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import { beforeEach, expect, test } from "vitest";
import { chatBeside, nextNeedingYou } from "./chat-steps.ts";

function chat(id: IdChat, extra: Partial<ChatsRow> = {}): ChatsRow {
  return {
    id,
    sequence: "1",
    title: id,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    ...extra,
  };
}

beforeEach(() => {
  document.body.innerHTML = ["chat_a", "chat_b", "chat_c"]
    .map((id) => `<div data-chat-id="${id}"></div>`)
    .join("");
});

test("stepping follows the order the sidebar shows and stops at its ends", () => {
  expect(chatBeside("chat_a", 1)).toBe("chat_b");
  expect(chatBeside("chat_c", -1)).toBe("chat_b");
  expect(chatBeside("chat_c", 1)).toBeUndefined();
  expect(chatBeside("chat_a", -1)).toBeUndefined();
});

test("with no listed chat open, stepping starts at the near end", () => {
  expect(chatBeside(undefined, 1)).toBe("chat_a");
  expect(chatBeside(undefined, -1)).toBe("chat_c");
  expect(chatBeside("chat_folded", 1)).toBe("chat_a");
});

test("stepping passes over the chats of a folded folder, and never comes back to where it was", () => {
  document.body.innerHTML = `<div data-chat-id="chat_a"></div>
    <div data-folded=""><div data-chat-id="chat_b"></div></div>
    <div hidden="until-found"><div data-chat-id="chat_d"></div></div>
    <div data-chat-id="chat_c"></div>`;

  expect(chatBeside("chat_c", -1)).toBe("chat_a");
  expect(chatBeside("chat_a", 1)).toBe("chat_c");
});

test("questions come before unread chats, and the walk wraps", () => {
  const chats = [
    chat("chat_unread", { unread: true }),
    chat("chat_read"),
    chat("chat_asks"),
    chat("chat_parent"),
    chat("chat_child", { parent: "chat_parent" }),
  ];
  const blocked = new Set<IdChat>(["chat_asks", "chat_child"]);

  expect(nextNeedingYou(chats, blocked, undefined)).toBe("chat_asks");
  expect(nextNeedingYou(chats, blocked, "chat_asks")).toBe("chat_parent");
  expect(nextNeedingYou(chats, blocked, "chat_parent")).toBe("chat_unread");
  expect(nextNeedingYou(chats, blocked, "chat_unread")).toBe("chat_asks");
  expect(nextNeedingYou(chats, new Set(), "chat_unread")).toBeUndefined();
});

test("archived, settled, stopped, failed, working, and side-chat asks do not count as needing you", () => {
  const chats = [
    chat("chat_archived", { unread: true, archived: true }),
    chat("chat_settled", { unread: true, settled: true }),
    chat("chat_running", { status: "running", unread: true }),
    chat("chat_failed", { status: "failed", unread: true }),
    chat("chat_stopped", { status: "stopped", unread: true }),
    chat("chat_parent"),
    chat("chat_side", { parent: "chat_parent", side: true }),
    chat("chat_archived_child", { parent: "chat_parent", archived: true }),
  ];
  const blocked = new Set<IdChat>(["chat_archived", "chat_side", "chat_archived_child"]);

  expect(nextNeedingYou(chats, blocked, undefined)).toBeUndefined();
});
