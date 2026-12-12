import { expect, test } from "vitest";
import { activeWindowTab, buildTabItems, initialWindowTabs, reduceTabs } from "./tab-state.ts";
import type { TabAction, WindowTabsState } from "./tab-state.ts";

function ids(): () => string {
  let next = 0;
  return () => `tab-${String((next += 1))}`;
}

function run(state: WindowTabsState, actions: readonly TabAction[]): WindowTabsState {
  const createId = ids();
  return actions.reduce((current, action) => reduceTabs(current, action, createId), state);
}

const CUSTOMIZE = { kind: "customize", section: undefined, folder: "/repo" } as const;

test("Customize opens once, and opening it again shows that tab", () => {
  const state = run(initialWindowTabs("first", "chat_a"), [
    { kind: "open", place: CUSTOMIZE, intent: "permanent" },
    { kind: "activate-tab", tabId: "first" },
    { kind: "open", place: CUSTOMIZE, intent: "permanent" },
  ]);

  expect(state.tabs.filter((tab) => tab.place.kind === "customize")).toHaveLength(1);
  expect(activeWindowTab(state).place.kind).toBe("customize");
  expect(buildTabItems(state, []).map((item) => item.title)).toEqual(["New Chat", "Customize"]);
});

test("switching Customize's tab keeps its folder, and a new folder replaces it", () => {
  const opened = run(initialWindowTabs("first", "chat_a"), [
    { kind: "open", place: CUSTOMIZE, intent: "permanent" },
    {
      kind: "open",
      place: { kind: "customize", section: "skills", folder: undefined },
      intent: "permanent",
    },
  ]);

  expect(activeWindowTab(opened).place).toEqual({
    kind: "customize",
    section: "skills",
    folder: "/repo",
  });

  const moved = run(opened, [
    {
      kind: "open",
      place: { kind: "customize", section: undefined, folder: "/other" },
      intent: "permanent",
    },
  ]);

  expect(activeWindowTab(moved).place).toEqual({
    kind: "customize",
    section: "skills",
    folder: "/other",
  });
});

test("New Chat from Customize turns that tab into the new chat instead of adding one", () => {
  const alone = run(initialWindowTabs("first"), [
    { kind: "open", place: CUSTOMIZE, intent: "permanent" },
    { kind: "new-tab" },
    { kind: "open", place: CUSTOMIZE, intent: "permanent" },
    { kind: "new-tab" },
  ]);

  expect(alone.tabs).toHaveLength(1);
  expect(activeWindowTab(alone).place.kind).toBe("blank");

  const beside = run(initialWindowTabs("first", "chat_a"), [
    { kind: "open", place: CUSTOMIZE, intent: "permanent" },
    { kind: "new-tab" },
  ]);

  expect(beside.tabs.map((tab) => tab.place.kind)).toEqual(["chat", "blank"]);
});

test("a closed Customize tab reopens", () => {
  const state = run(initialWindowTabs("first", "chat_a"), [
    { kind: "open", place: CUSTOMIZE, intent: "permanent" },
  ]);
  const customize = activeWindowTab(state);
  const closed = run(state, [{ kind: "close-tab", tabId: customize.id }]);

  expect(closed.tabs.some((tab) => tab.place.kind === "customize")).toBe(false);
  expect(activeWindowTab(run(closed, [{ kind: "reopen-tab" }])).place.kind).toBe("customize");
});
