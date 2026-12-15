import { expect, test } from "vitest";
import type { ChatsRow } from "@nyte-ai/sdk/server";
import { paneMenu, tabMenu } from "./tab-state.ts";
import type { TabItemView } from "./tab-state.ts";

const chatTab: TabItemView = {
  id: "tab_chat",
  title: "Fix the composer",
  chatId: "chat_1",
  icon: "new-chat",
  preview: false,
  panes: 1,
  mark: { state: "done", unread: false },
  chat: { pinned: false, folder: "/work/nyte", subagent: false },
};

const newChatTab: TabItemView = {
  id: "tab_new",
  title: "New Chat",
  chatId: undefined,
  icon: "new-chat",
  preview: false,
  panes: 1,
};

test("a lone new chat tab has nothing to offer, so it gets no menu", () => {
  expect(tabMenu(newChatTab, [newChatTab])).toEqual({
    keepOpen: false,
    closable: false,
    closeOthers: false,
    closeRight: false,
  });
});

test("a lone chat tab offers the chat's actions and no closing", () => {
  expect(tabMenu(chatTab, [chatTab])).toEqual({
    keepOpen: false,
    chat: { id: "chat_1", pinned: false, pinnable: true, forkable: true, folder: "/work/nyte" },
    closable: false,
    closeOthers: false,
    closeRight: false,
  });
});

test("a chat whose run is going can't be forked", () => {
  for (const state of ["working", "retrying", "waiting"] as const) {
    expect(tabMenu({ ...chatTab, mark: { state, unread: false } }, [chatTab]).chat?.forkable).toBe(
      false,
    );
  }
  expect(
    tabMenu({ ...chatTab, mark: { state: "failed", unread: false } }, [chatTab]).chat?.forkable,
  ).toBe(true);
});

test("Close Others needs another tab, and Close to the Right a tab after this one", () => {
  const tabs = [chatTab, newChatTab];

  expect(tabMenu(chatTab, tabs)).toMatchObject({
    closable: true,
    closeOthers: true,
    closeRight: true,
  });
  expect(tabMenu(newChatTab, tabs)).toMatchObject({ closeOthers: true, closeRight: false });
});

test("a pane's title offers its chat's actions and Keep Open for a preview tab, and never closes the tab", () => {
  const row: ChatsRow = {
    id: "chat_1",
    title: "Fix the composer",
    folder: "/work/nyte",
    created_at: "2026-12-11T10:00:00Z",
    updated_at: "2026-12-11T14:00:00Z",
    sequence: "1",
    status: "completed",
  };

  expect(paneMenu(row, true)).toEqual({
    keepOpen: true,
    chat: { id: "chat_1", pinned: false, pinnable: true, forkable: true, folder: "/work/nyte" },
    closable: false,
    closeOthers: false,
    closeRight: false,
  });
  expect(paneMenu(row, false, new Set(["chat_1"])).chat?.forkable).toBe(false);
  expect(paneMenu(undefined, false)).toEqual({
    keepOpen: false,
    closable: false,
    closeOthers: false,
    closeRight: false,
  });
});
