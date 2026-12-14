import { expect, test } from "vitest";
import { applyDeskOps } from "../layout/desk.ts";
import type { Desk } from "../layout/desk.ts";
import { importStrip, parseStrip, readStoredTabs } from "./stored-tabs.ts";
import type { StoredStrip } from "./stored-tabs.ts";
import {
  CUSTOMIZE_TAB_ID,
  EMPTY_PRESENTATION,
  listDraftPanes,
  tabPanes,
  tabPlace,
  windowTabs,
} from "./tab-state.ts";
import { reduceTabs } from "./tab-ops.ts";
import type { TabAction, TabsSource, WindowTab } from "./tab-state.ts";

const KEY = "nyte.desktop.window.v1:tabs";

let ids = 0;
const createId = (): string => `new_${String((ids += 1))}`;

function memoryArea() {
  const items = new Map<string, string>();

  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
    items,
  };
}

const pane = (id: string, content: unknown) => ({ kind: "pane", id, content });

const SAVED = {
  version: 2,
  tabs: [
    {
      id: "tab_1",
      preview: false,
      view: {
        kind: "chats",
        layout: { root: pane("tab_1", { kind: "chat", chatId: "chat_a" }), focus: ["tab_1"] },
      },
    },
    {
      id: "tab_2",
      preview: false,
      view: {
        kind: "chats",
        layout: {
          root: {
            kind: "split",
            id: "split_1",
            direction: "row",
            children: [
              { node: pane("tab_2", { kind: "chat", chatId: "chat_b" }), size: 2 },
              {
                node: pane("pane_x", { kind: "blank", draft: "draft_x", startedAt: 5 }),
                size: 1,
              },
            ],
          },
          focus: ["pane_x", "tab_2"],
        },
      },
    },
    { id: "tab_3", preview: false, view: { kind: "customize", section: "skills" } },
  ],
  activeTabId: "tab_2",
  recent: ["tab_1", "tab_3"],
  closed: [
    {
      tab: {
        id: "tab_0",
        preview: false,
        view: {
          kind: "chats",
          layout: { root: pane("tab_0", { kind: "chat", chatId: "chat_z" }), focus: ["tab_0"] },
        },
      },
      index: 0,
    },
  ],
};

function freshDesk(): Desk {
  return {
    id: "desk_main",
    label: "Main",
    revision: 1,
    tabs: [
      {
        id: "created",
        preview: false,
        layout: {
          root: { kind: "pane", id: "created", content: { kind: "draft", draft: "created" } },
        },
      },
    ],
    benches: [],
  };
}

function strip(): StoredStrip {
  const parsed = parseStrip(SAVED);

  if (parsed === undefined) throw new Error("The saved strip doesn't read");

  return parsed;
}

function shown(tab: WindowTab | undefined): readonly string[] {
  return tab === undefined
    ? []
    : tabPanes(tab).map((entry) => (entry.content.kind === "chat" ? entry.content.chat : "new"));
}

test("a save that can't be read brings nothing in", () => {
  const area = memoryArea();

  expect(readStoredTabs(area)).toBeUndefined();
  area.setItem(KEY, "{");
  expect(readStoredTabs(area)).toBeUndefined();
  area.setItem(KEY, JSON.stringify({ version: 1, tabs: [] }));
  expect(readStoredTabs(area)).toBeUndefined();
});

test("the old strip comes to an empty desk in one batch, with new IDs and the drafts it held", () => {
  const desk = freshDesk();
  const change = importStrip(strip(), desk, createId, () => false);

  expect(change.ops.map((op) => op.kind)).toEqual(["tab.open", "tab.open", "tab.close"]);
  expect(change.ops.at(-1)).toEqual({ kind: "tab.close", tab: "created" });

  const result = applyDeskOps(desk, change.ops);

  if (result.kind === "error") throw new Error(result.code);
  const view = windowTabs({ desk: result.desk, local: change.local });

  expect(view.tabs.map((tab) => tab.id)).not.toContain("tab_1");
  expect(view.tabs.map((tab) => shown(tab))).toEqual([["chat_a"], ["chat_b", "new"], []]);
  expect(view.tabs.map((tab) => tabPlace(tab).kind)).toEqual(["chat", "blank", "customize"]);
  expect(listDraftPanes(view).map((entry) => entry.draft)).toEqual(["draft_x"]);
  expect(view.activeTabId).toBe(view.tabs[1]?.id);
  expect(view.recent).toEqual([view.tabs[0]?.id, CUSTOMIZE_TAB_ID]);
  expect(view.closed.map((entry) => tabPlace(entry.tab))).toEqual([
    { kind: "chat", chatId: "chat_z" },
  ]);
});

test("a desk another Mac already filled keeps its tabs; this device keeps Customize and Reopen", () => {
  const filled = applyDeskOps(freshDesk(), [
    {
      kind: "pane.replace",
      layout: { tab: "created" },
      pane: "created",
      content: { kind: "chat", chat: "chat_q" },
    },
  ]);

  if (filled.kind === "error") throw new Error(filled.code);
  const change = importStrip(strip(), filled.desk, createId, () => false);

  expect(change.ops).toEqual([]);
  expect(change.local.customize).toEqual({
    kind: "customize",
    section: "skills",
    folder: undefined,
  });
  expect(change.local.closed).toHaveLength(1);
});

test("a New Chat tab holding typed text on this device stays through the import", () => {
  const change = importStrip(strip(), freshDesk(), createId, (draft) => draft === "created");

  expect(change.ops.map((op) => op.kind)).toEqual(["tab.open", "tab.open"]);
});

test("a window saved before panes comes back with one pane a tab, drafts kept by the tab's ID", () => {
  const restored = parseStrip({
    version: 1,
    tabs: [
      { id: "tab_a", place: { kind: "chat", chatId: "chat_a" }, preview: false },
      { id: "tab_b", place: { kind: "blank", startedAt: 5 }, preview: false },
    ],
    activeTabId: "tab_b",
    recent: ["tab_a"],
    closed: [],
  });
  const change = importStrip(restored ?? strip(), freshDesk(), createId, () => false);
  const result = applyDeskOps(freshDesk(), change.ops);

  if (result.kind === "error") throw new Error(result.code);
  const view = windowTabs({ desk: result.desk, local: change.local });

  expect(view.tabs.map((tab) => shown(tab))).toEqual([["chat_a"], ["new"]]);
  expect(listDraftPanes(view)).toEqual([
    { tabId: view.activeTabId, pane: expect.any(String), draft: "tab_b", startedAt: 5 },
  ]);
});

test("a New Chat tab holding a draft stays its own tab, and Reopen brings it back once closed", () => {
  const drafted = (draft: string): boolean => draft === "draft_first";
  let source: TabsSource = {
    desk: {
      ...freshDesk(),
      tabs: [
        {
          id: "tab_first",
          preview: false,
          layout: {
            root: {
              kind: "pane",
              id: "pane_first",
              content: { kind: "draft", draft: "draft_first", started_at: 1 },
            },
          },
        },
      ],
    },
    local: { ...EMPTY_PRESENTATION, activeTabId: "tab_first" },
  };
  const step = (action: TabAction): void => {
    const change = reduceTabs(source, action, createId, drafted);
    const result = applyDeskOps(source.desk, change.ops);

    if (result.kind === "error") throw new Error(result.code);
    source = { desk: result.desk, local: change.local };
  };
  const kinds = (): readonly string[] => windowTabs(source).tabs.map((tab) => tabPlace(tab).kind);

  step({ kind: "open", place: { kind: "chat", chatId: "chat_a" }, intent: "preview" });
  expect(kinds()).toEqual(["blank", "chat"]);

  step({ kind: "new-tab" });
  expect(kinds()).toEqual(["blank", "chat", "blank"]);
  expect(windowTabs(source).activeTabId).not.toBe("tab_first");

  step({ kind: "close-tab", tabId: "tab_first" });
  step({ kind: "reopen-tab" });

  expect(windowTabs(source).tabs[0]?.id).toBe("tab_first");
  expect(windowTabs(source).activeTabId).toBe("tab_first");
});
