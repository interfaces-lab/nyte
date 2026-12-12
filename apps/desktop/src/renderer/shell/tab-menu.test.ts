import { expect, test } from "vitest";
import { tabMenu, tabMenuEmpty } from "./tab-state.ts";
import type { TabItemView } from "./tab-state.ts";

const chatTab: TabItemView = {
  id: "tab_chat",
  title: "Fix the composer",
  chatId: "chat_1",
  icon: "new-chat",
  preview: false,
  mark: { state: "done", unread: false },
  chat: { pinned: false, folder: "/work/nyte" },
};

const newChatTab: TabItemView = {
  id: "tab_new",
  title: "New Chat",
  chatId: undefined,
  icon: "new-chat",
  preview: false,
};

test("a lone new chat tab has nothing to offer, so it gets no menu", () => {
  const menu = tabMenu(newChatTab, 1);

  expect(menu).toEqual({ keepOpen: false, closable: false });
  expect(tabMenuEmpty(menu)).toBe(true);
});

test("a lone chat tab offers the chat's actions and no closing", () => {
  expect(tabMenu(chatTab, 1)).toEqual({
    keepOpen: false,
    chat: { id: "chat_1", pinned: false, forkable: true, folder: "/work/nyte" },
    closable: false,
  });
});

test("closing shows only while another tab is left to show", () => {
  expect(tabMenu(newChatTab, 2).closable).toBe(true);
  expect(tabMenuEmpty(tabMenu(newChatTab, 2))).toBe(false);
});

test("a chat whose run is going can't be forked", () => {
  for (const state of ["working", "retrying", "waiting"] as const) {
    expect(tabMenu({ ...chatTab, mark: { state, unread: false } }, 1).chat?.forkable).toBe(false);
  }
  expect(tabMenu({ ...chatTab, mark: { state: "failed", unread: false } }, 1).chat?.forkable).toBe(
    true,
  );
});

test("a preview tab offers Keep Open", () => {
  expect(tabMenu({ ...newChatTab, preview: true }, 1).keepOpen).toBe(true);
});
