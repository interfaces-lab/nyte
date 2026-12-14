import { expect, test } from "vitest";
import { applyDeskOps } from "../layout/desk.ts";
import type { Desk } from "../layout/desk.ts";
import {
  activeWindowTab,
  buildTabItems,
  CUSTOMIZE_TAB_ID,
  EMPTY_PRESENTATION,
  tabPlace,
  windowTabs,
} from "./tab-state.ts";
import { reduceTabs } from "./tab-ops.ts";
import type { ChatPane, TabAction, TabPlace, TabsSource } from "./tab-state.ts";

function ids(): () => string {
  let next = 0;
  return () => `tab-${String((next += 1))}`;
}

function start(chat?: string): TabsSource {
  const content: ChatPane =
    chat === undefined ? { kind: "draft", draft: "draft", started_at: 1 } : { kind: "chat", chat };
  const desk: Desk = {
    id: "desk_main",
    label: "Main",
    revision: 1,
    tabs: [
      { id: "first", preview: false, layout: { root: { kind: "pane", id: "pane", content } } },
    ],
    benches: [],
  };

  return { desk, local: { ...EMPTY_PRESENTATION, activeTabId: "first" } };
}

function run(state: TabsSource, actions: readonly TabAction[]): TabsSource {
  const createId = ids();

  return actions.reduce((current, action) => {
    const change = reduceTabs(current, action, createId);
    const result = applyDeskOps(current.desk, change.ops);

    if (result.kind === "error") throw new Error(`The desk refused ${result.code}`);

    return { desk: result.desk, local: change.local };
  }, state);
}

function activePlace(state: TabsSource): TabPlace | undefined {
  const tab = activeWindowTab(windowTabs(state));

  return tab === undefined ? undefined : tabPlace(tab);
}

const CUSTOMIZE = { kind: "customize", section: undefined, folder: "/repo" } as const;

test("Customize opens once, after the desk's tabs, and opening it again shows that tab", () => {
  const state = run(start("chat_a"), [
    { kind: "open", place: CUSTOMIZE, intent: "permanent" },
    { kind: "activate-tab", tabId: "first" },
    { kind: "open", place: CUSTOMIZE, intent: "permanent" },
  ]);
  const shown = windowTabs(state);

  expect(shown.tabs.filter((tab) => tabPlace(tab).kind === "customize")).toHaveLength(1);
  expect(activePlace(state)?.kind).toBe("customize");
  expect(buildTabItems(shown, []).map((item) => item.title)).toEqual(["New Chat", "Customize"]);
  expect(state.desk.tabs.map((tab) => tab.id)).toEqual(["first"]);
});

test("Customize lives on this device: opening, switching and closing it sends nothing", () => {
  const source = start("chat_a");
  const createId = ids();

  for (const action of [
    { kind: "open", place: CUSTOMIZE, intent: "permanent" },
    { kind: "move-tab", tabId: CUSTOMIZE_TAB_ID, index: 0 },
    { kind: "close-tab", tabId: CUSTOMIZE_TAB_ID },
  ] satisfies TabAction[]) {
    expect(reduceTabs(source, action, createId).ops).toEqual([]);
  }
});

test("switching Customize's tab keeps its folder, and a new folder replaces it", () => {
  const opened = run(start("chat_a"), [
    { kind: "open", place: CUSTOMIZE, intent: "permanent" },
    {
      kind: "open",
      place: { kind: "customize", section: "skills", folder: undefined },
      intent: "permanent",
    },
  ]);

  expect(activePlace(opened)).toEqual({ kind: "customize", section: "skills", folder: "/repo" });

  const moved = run(opened, [
    {
      kind: "open",
      place: { kind: "customize", section: undefined, folder: "/other" },
      intent: "permanent",
    },
  ]);

  expect(activePlace(moved)).toEqual({ kind: "customize", section: "skills", folder: "/other" });
});

test("New Chat from Customize adds no tab: it shows the empty New Chat, or turns Customize into one", () => {
  const alone = run(start(), [
    { kind: "open", place: CUSTOMIZE, intent: "permanent" },
    { kind: "new-tab" },
    { kind: "open", place: CUSTOMIZE, intent: "permanent" },
    { kind: "new-tab" },
  ]);

  expect(alone.desk.tabs).toHaveLength(1);
  expect(activePlace(alone)?.kind).toBe("blank");

  const beside = run(start("chat_a"), [
    { kind: "open", place: CUSTOMIZE, intent: "permanent" },
    { kind: "new-tab" },
  ]);

  expect(windowTabs(beside).tabs.map((tab) => tabPlace(tab).kind)).toEqual(["chat", "blank"]);
});

test("a closed Customize tab reopens", () => {
  const state = run(start("chat_a"), [{ kind: "open", place: CUSTOMIZE, intent: "permanent" }]);
  const closed = run(state, [{ kind: "close-tab", tabId: CUSTOMIZE_TAB_ID }]);

  expect(windowTabs(closed).tabs.some((tab) => tabPlace(tab).kind === "customize")).toBe(false);
  expect(activePlace(run(closed, [{ kind: "reopen-tab" }]))?.kind).toBe("customize");
});
