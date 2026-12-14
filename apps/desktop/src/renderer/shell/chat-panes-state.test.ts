import { expect, test } from "vitest";
import { applyDeskOps } from "../layout/desk.ts";
import type { Desk, DeskOp } from "../layout/desk.ts";
import {
  activeWindowTab,
  buildTabItems,
  EMPTY_PRESENTATION,
  findChatPane,
  listDraftPanes,
  resolveTabShortcut,
  tabFocus,
  tabPanes,
  tabPlace,
  windowTabs,
} from "./tab-state.ts";
import { reduceTabs } from "./tab-ops.ts";
import type { ChatPane, TabAction, TabsSource, WindowTab } from "./tab-state.ts";

let ids = 0;
const createId = (): string => `id_${String((ids += 1))}`;

function start(content: ChatPane = { kind: "draft", draft: "draft_a", started_at: 1 }): TabsSource {
  const desk: Desk = {
    id: "desk_main",
    label: "Main",
    revision: 1,
    tabs: [
      { id: "tab_a", preview: false, layout: { root: { kind: "pane", id: "pane_a", content } } },
    ],
    benches: [],
  };

  return { desk, local: { ...EMPTY_PRESENTATION, activeTabId: "tab_a" } };
}

function step(
  source: TabsSource,
  action: TabAction,
): { source: TabsSource; ops: readonly DeskOp[] } {
  const change = reduceTabs(source, action, createId);
  const result = applyDeskOps(source.desk, change.ops);

  if (result.kind === "error") throw new Error(`The desk refused ${result.code}`);

  return { source: { desk: result.desk, local: change.local }, ops: change.ops };
}

function run(source: TabsSource, ...actions: TabAction[]): TabsSource {
  return actions.reduce((current, action) => step(current, action).source, source);
}

function active(source: TabsSource): WindowTab {
  const tab = activeWindowTab(windowTabs(source));

  if (tab === undefined) throw new Error("No tab shows");

  return tab;
}

function shown(tab: WindowTab): readonly string[] {
  return tabPanes(tab).map((pane) => (pane.content.kind === "chat" ? pane.content.chat : "new"));
}

const withChat = (): TabsSource =>
  run(start(), { kind: "open", place: { kind: "chat", chatId: "chat_a" }, intent: "permanent" });

test("Split adds a New Chat pane beside the focused one, with its own draft, and focuses it", () => {
  const { source, ops } = step(withChat(), { kind: "split", edge: "end" });
  const tab = active(source);

  expect(ops).toEqual([
    {
      kind: "pane.open",
      layout: { tab: "tab_a" },
      new_pane: {
        id: expect.any(String),
        content: { kind: "draft", draft: expect.any(String), started_at: expect.any(Number) },
      },
      place: { kind: "beside", target: "pane_a", edge: "end" },
    },
  ]);
  expect(shown(tab)).toEqual(["chat_a", "new"]);
  expect(tabPlace(tab).kind).toBe("blank");
  expect(listDraftPanes(windowTabs(source)).map((pane) => pane.draft)).not.toContain("draft_a");
});

test("a split preview tab is kept, so the next preview doesn't take it", () => {
  const preview = run(start(), {
    kind: "open",
    place: { kind: "chat", chatId: "chat_a" },
    intent: "preview",
  });
  const { source, ops } = step(preview, { kind: "split", edge: "end" });

  expect(ops.map((op) => op.kind)).toEqual(["pane.open", "tab.set"]);
  expect(active(source).preview).toBe(false);
});

test("a tab takes at most six chat panes, and a seventh split sends nothing", () => {
  const full = run(
    withChat(),
    ...Array.from({ length: 5 }, (): TabAction => ({ kind: "split", edge: "end" })),
  );

  expect(tabPanes(active(full))).toHaveLength(6);
  expect(step(full, { kind: "split", edge: "end" }).ops).toEqual([]);
});

test("opening a chat another pane shows focuses that pane instead of opening it twice", () => {
  const split = run(withChat(), { kind: "split", edge: "end" });
  const { source, ops } = step(split, {
    kind: "open",
    place: { kind: "chat", chatId: "chat_a" },
    intent: "preview",
  });

  expect(ops).toEqual([]);
  expect(source.desk.tabs).toHaveLength(1);
  expect(tabPlace(active(source))).toEqual({ kind: "chat", chatId: "chat_a" });
});

test("a chat dropped on a pane's edge opens beside it, and in the centre takes its place", () => {
  const state = withChat();
  const beside = step(state, {
    kind: "drop-chat",
    chatId: "chat_b",
    pane: "pane_a",
    edge: "bottom",
  });

  expect(beside.ops).toEqual([
    {
      kind: "pane.open",
      layout: { tab: "tab_a" },
      new_pane: { id: expect.any(String), content: { kind: "chat", chat: "chat_b" } },
      place: { kind: "beside", target: "pane_a", edge: "bottom" },
    },
  ]);
  expect(shown(active(beside.source))).toEqual(["chat_a", "chat_b"]);
  expect(tabPlace(active(beside.source))).toEqual({ kind: "chat", chatId: "chat_b" });

  const replaced = step(state, {
    kind: "drop-chat",
    chatId: "chat_c",
    pane: "pane_a",
    edge: "center",
  });

  expect(replaced.ops).toEqual([
    {
      kind: "pane.replace",
      layout: { tab: "tab_a" },
      pane: "pane_a",
      content: { kind: "chat", chat: "chat_c" },
    },
  ]);
  expect(shown(active(replaced.source))).toEqual(["chat_c"]);
});

test("a chat dropped on the centre of another pane of its tab swaps the two", () => {
  const state = run(withChat(), {
    kind: "drop-chat",
    chatId: "chat_b",
    pane: "pane_a",
    edge: "end",
  });
  const { source, ops } = step(state, {
    kind: "drop-chat",
    chatId: "chat_b",
    pane: "pane_a",
    edge: "center",
  });

  expect(ops.map((op) => op.kind)).toEqual(["pane.replace", "pane.replace", "pane.replace"]);
  expect(shown(active(source))).toEqual(["chat_b", "chat_a"]);
  expect(tabFocus(active(source))?.id).toBe("pane_a");
});

test("a chat dropped here leaves the tab that showed it, and a lone tab closes, in one batch", () => {
  const two = run(
    withChat(),
    { kind: "open", place: { kind: "chat", chatId: "chat_b" }, intent: "permanent" },
    { kind: "activate-tab", tabId: "tab_a" },
  );
  const other = findChatPane(windowTabs(two), "chat_b")?.tab.id ?? "";
  const { source, ops } = step(two, {
    kind: "drop-chat",
    chatId: "chat_b",
    pane: "pane_a",
    edge: "end",
  });

  expect(ops.map((op) => op.kind)).toEqual(["tab.close", "pane.open"]);
  expect(ops[0]).toEqual({ kind: "tab.close", tab: other });
  expect(source.desk.tabs).toHaveLength(1);
  expect(shown(active(source))).toEqual(["chat_a", "chat_b"]);
  expect(findChatPane(windowTabs(source), "chat_b")?.tab.id).toBe("tab_a");
});

test("Close Pane closes one pane, and the last pane closes its tab", () => {
  const split = run(withChat(), { kind: "split", edge: "end" });
  const blank = tabFocus(active(split))?.id ?? "";
  const one = step(split, { kind: "close-pane", tabId: "tab_a", pane: blank });

  expect(one.ops).toEqual([{ kind: "pane.close", layout: { tab: "tab_a" }, pane: blank }]);
  expect(shown(active(one.source))).toEqual(["chat_a"]);

  const fresh = run(one.source, { kind: "new-tab" });
  const gone = step(fresh, { kind: "close-pane", tabId: "tab_a", pane: "pane_a" });

  expect(gone.ops).toEqual([{ kind: "tab.close", tab: "tab_a" }]);
  expect(windowTabs(gone.source).tabs.map((tab) => tab.id)).not.toContain("tab_a");
});

test("a pane the server closes hands the focus to the pane focused before it", () => {
  const state = run(
    withChat(),
    { kind: "drop-chat", chatId: "chat_b", pane: "pane_a", edge: "end" },
    { kind: "pane", tabId: "tab_a", action: { kind: "focus", pane: "pane_a" } },
  );
  const paneB = findChatPane(windowTabs(state), "chat_b")?.pane ?? "";
  const refocused = run(state, {
    kind: "pane",
    tabId: "tab_a",
    action: { kind: "focus", pane: paneB },
  });
  const closed = applyDeskOps(refocused.desk, [
    { kind: "pane.close", layout: { tab: "tab_a" }, pane: paneB },
  ]);

  expect(closed.kind).toBe("ok");
  const after: TabsSource = {
    desk: closed.kind === "ok" ? closed.desk : refocused.desk,
    local: refocused.local,
  };

  expect(tabFocus(active(after))?.id).toBe("pane_a");
});

test("a deleted chat sends nothing from here, and Reopen no longer brings it back", () => {
  const state = run(
    withChat(),
    { kind: "open", place: { kind: "chat", chatId: "chat_b" }, intent: "permanent" },
    { kind: "close-tab", tabId: "tab_a" },
  );

  expect(windowTabs(state).closed).toHaveLength(1);
  const { source, ops } = step(state, { kind: "close-chats", chatIds: new Set(["chat_a"]) });

  expect(ops).toEqual([]);
  expect(windowTabs(source).closed).toEqual([]);
});

test("Close Others and Close to the Right keep the tab they were asked from", () => {
  const three = run(
    withChat(),
    { kind: "open", place: { kind: "chat", chatId: "chat_b" }, intent: "permanent" },
    { kind: "open", place: { kind: "chat", chatId: "chat_c" }, intent: "permanent" },
  );
  const middle = three.desk.tabs[1]?.id ?? "";
  const last = three.desk.tabs[2]?.id ?? "";
  const right = step(three, { kind: "close-right", tabId: middle });

  expect(right.ops).toEqual([{ kind: "tab.close", tab: last }]);
  expect(windowTabs(right.source).tabs.map((tab) => tab.id)).toEqual(["tab_a", middle]);

  const others = step(three, { kind: "close-others", tabId: middle });

  expect(others.ops).toEqual([
    { kind: "tab.close", tab: "tab_a" },
    { kind: "tab.close", tab: last },
  ]);
  expect(windowTabs(others.source).tabs.map((tab) => tab.id)).toEqual([middle]);
  expect(windowTabs(others.source).activeTabId).toBe(middle);
});

test("a tab moves to another index", () => {
  const three = run(
    withChat(),
    { kind: "open", place: { kind: "chat", chatId: "chat_b" }, intent: "permanent" },
    { kind: "open", place: { kind: "chat", chatId: "chat_c" }, intent: "permanent" },
  );
  const { source, ops } = step(three, { kind: "move-tab", tabId: "tab_a", index: 2 });

  expect(ops).toEqual([{ kind: "tab.move", tab: "tab_a", index: 2 }]);
  expect(windowTabs(source).tabs.map((tab) => tabPlace(tab))).toEqual([
    { kind: "chat", chatId: "chat_b" },
    { kind: "chat", chatId: "chat_c" },
    { kind: "chat", chatId: "chat_a" },
  ]);
});

test("the tab item names the focused pane's chat and counts the panes", () => {
  const state = run(withChat(), {
    kind: "drop-chat",
    chatId: "chat_b",
    pane: "pane_a",
    edge: "end",
  });
  const [item] = buildTabItems(windowTabs(state), [
    { id: "chat_a", title: "Alpha", created_at: "", updated_at: "", sequence: "1" },
    { id: "chat_b", title: "Beta", created_at: "", updated_at: "", sequence: "1" },
  ]);

  expect(item).toMatchObject({ title: "Beta", panes: 2, icon: "split-right" });
});

test("⌘D splits to the right and ⌘⇧D splits down", () => {
  const key = {
    key: "d",
    code: "KeyD",
    metaKey: true,
    ctrlKey: false,
    altKey: false,
    defaultPrevented: false,
    isComposing: false,
  };

  expect(resolveTabShortcut({ ...key, shiftKey: false }, true)).toEqual({
    kind: "split",
    edge: "end",
  });
  expect(resolveTabShortcut({ ...key, shiftKey: true }, true)).toEqual({
    kind: "split",
    edge: "bottom",
  });
});

test("a closed split tab reopens with its panes, sizes and focus", () => {
  const state = run(
    withChat(),
    { kind: "drop-chat", chatId: "chat_b", pane: "pane_a", edge: "end" },
    { kind: "new-tab" },
  );
  const before = windowTabs(state).tabs[0];
  const reopened = run(state, { kind: "close-tab", tabId: "tab_a" }, { kind: "reopen-tab" });

  expect(active(reopened)).toEqual(before);
});
