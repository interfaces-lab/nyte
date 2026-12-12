import { afterEach, expect, test, vi } from "vitest";
import {
  parseStrip,
  readStoredTabs,
  storeStrip,
  windowTabsStore,
  withoutPreviews,
} from "./stored-tabs.ts";
import { initialWindowTabs, reduceTabs } from "./tab-state.ts";
import type { TabAction, WindowTabsState } from "./tab-state.ts";

let ids = 0;
const createId = (): string => `tab_${String((ids += 1))}`;

function after(actions: readonly TabAction[]): WindowTabsState {
  return actions.reduce(
    (state, action) => reduceTabs(state, action, createId),
    initialWindowTabs("tab_first"),
  );
}

function memoryArea() {
  const items = new Map<string, string>();

  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    items,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

const kept = after([
  { kind: "open", place: { kind: "chat", chatId: "chat_a" }, intent: "permanent" },
  { kind: "open", place: { kind: "chat", chatId: "chat_b" }, intent: "permanent" },
  {
    kind: "open",
    place: { kind: "customize", section: "skills", folder: "/work" },
    intent: "permanent",
  },
  { kind: "activate-tab", tabId: "tab_1" },
  { kind: "new-tab" },
  { kind: "close-tab", tabId: "tab_1" },
  { kind: "activate-tab", tabId: "tab_2" },
]);

test("tabs, the active one, the visit order and closed tabs come back as they were saved", () => {
  expect(kept.tabs.map((tab) => tab.place.kind)).toEqual(["chat", "customize", "blank"]);
  expect(kept.closed.map((closed) => closed.tab.id)).toEqual(["tab_1"]);
  expect(parseStrip(JSON.parse(JSON.stringify(storeStrip(kept))))).toEqual(kept);
});

test("a preview tab isn't kept: the tab visited before it is active again", () => {
  const previewing = reduceTabs(
    kept,
    { kind: "open", place: { kind: "chat", chatId: "chat_c" }, intent: "preview" },
    createId,
  );

  expect(previewing.tabs.some((tab) => tab.preview)).toBe(true);

  const saved = withoutPreviews(previewing, createId);

  expect(saved.tabs).toEqual(kept.tabs);
  expect(saved.activeTabId).toBe("tab_2");
  expect(saved.closed).toEqual(kept.closed);
});

test("a window holding only a preview tab comes back on a New Chat tab", () => {
  const previewing = reduceTabs(
    initialWindowTabs("tab_first"),
    { kind: "open", place: { kind: "chat", chatId: "chat_c" }, intent: "preview" },
    createId,
  );
  const saved = withoutPreviews(previewing, createId);

  expect(saved.tabs.map((tab) => tab.place.kind)).toEqual(["blank"]);
});

test("a save that can't be read starts the window fresh", () => {
  const area = memoryArea();

  expect(readStoredTabs(area)).toBeUndefined();
  area.setItem("nyte.desktop.window.v1:tabs", "{");
  expect(readStoredTabs(area)).toBeUndefined();
  area.setItem("nyte.desktop.window.v1:tabs", JSON.stringify({ version: 1, tabs: [] }));
  expect(readStoredTabs(area)).toBeUndefined();
});

test("the store saves a moment after a change, and reads back what it saved", () => {
  vi.useFakeTimers();
  const area = memoryArea();
  const changes: WindowTabsState[] = [];
  const store = windowTabsStore(initialWindowTabs("tab_first"), createId, {
    area,
    onChange: (state) => changes.push(state),
  });

  store.dispatch({ kind: "open", place: { kind: "chat", chatId: "chat_a" }, intent: "permanent" });
  store.dispatch({ kind: "new-tab" });

  expect(area.items.size).toBe(0);
  expect(changes).toHaveLength(2);

  vi.advanceTimersByTime(250);

  expect(readStoredTabs(area)).toEqual(store.getSnapshot());
});

test("a New Chat tab holding a draft stays its own tab, and Reopen brings it back once closed", () => {
  const drafted = (tabId: string): boolean => tabId === "tab_first";
  const step = (state: WindowTabsState, action: TabAction): WindowTabsState =>
    reduceTabs(state, action, createId, drafted);

  const opened = step(initialWindowTabs("tab_first"), {
    kind: "open",
    place: { kind: "chat", chatId: "chat_a" },
    intent: "preview",
  });

  expect(opened.tabs.map((tab) => tab.place.kind)).toEqual(["blank", "chat"]);

  const fresh = step(opened, { kind: "new-tab" });

  expect(fresh.tabs.map((tab) => tab.place.kind)).toEqual(["blank", "chat", "blank"]);
  expect(fresh.activeTabId).not.toBe("tab_first");

  const reopened = step(step(fresh, { kind: "close-tab", tabId: "tab_first" }), {
    kind: "reopen-tab",
  });

  expect(reopened.tabs[0]?.id).toBe("tab_first");
  expect(reopened.activeTabId).toBe("tab_first");
});
