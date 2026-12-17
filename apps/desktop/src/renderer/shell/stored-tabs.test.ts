import { expect, test } from "vitest";
import { applyDeskOps } from "../layout/desk.ts";
import type { Desk } from "../layout/desk.ts";
import { focusedPane, listPanes } from "../layout/tree.ts";
import { listDraftPanes, windowLayout } from "./chat-layout.ts";
import type { LayoutChange, WindowLayout } from "./chat-layout.ts";
import { importStrip, parseStrip, readStoredTabs } from "./stored-tabs.ts";
import type { StoredStrip } from "./stored-tabs.ts";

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

function imported(desk: Desk, change: LayoutChange): WindowLayout {
  const result = applyDeskOps(desk, change.ops);

  if (result.kind === "error") throw new Error(result.code);
  const shown = windowLayout({ desk: result.desk, local: change.local });

  if (shown === undefined) throw new Error("No layout shows");
  expect(result.desk.tabs).toHaveLength(1);

  return shown;
}

function panes(shown: WindowLayout): readonly string[] {
  return listPanes(shown.layout.root).map((entry) =>
    entry.content.kind === "chat" ? entry.content.chat : "new",
  );
}

test("a save that can't be read brings nothing in", () => {
  const area = memoryArea();

  expect(readStoredTabs(area)).toBeUndefined();
  area.setItem(KEY, "{");
  expect(readStoredTabs(area)).toBeUndefined();
  area.setItem(KEY, JSON.stringify({ version: 1, tabs: [] }));
  expect(readStoredTabs(area)).toBeUndefined();
});

test("the old strip comes to an empty desk in one batch as the one layout: the tab that showed, with new IDs and its drafts", () => {
  const desk = freshDesk();
  const change = importStrip(strip(), desk, createId);

  expect(change.ops.map((op) => op.kind)).toEqual(["tab.open", "tab.close"]);
  expect(change.ops.at(-1)).toEqual({ kind: "tab.close", tab: "created" });

  const shown = imported(desk, change);

  expect(shown.tabId).not.toBe("tab_2");
  expect(panes(shown)).toEqual(["chat_b", "new"]);
  expect(listDraftPanes(shown.layout).map((entry) => entry.draft)).toEqual(["draft_x"]);
  expect(focusedPane(shown.layout).content).toMatchObject({ kind: "draft", draft: "draft_x" });
});

test("a desk another Mac already filled keeps its layout", () => {
  const filled = applyDeskOps(freshDesk(), [
    {
      kind: "pane.replace",
      layout: { tab: "created" },
      pane: "created",
      content: { kind: "chat", chat: "chat_q" },
    },
  ]);

  if (filled.kind === "error") throw new Error(filled.code);

  expect(importStrip(strip(), filled.desk, createId).ops).toEqual([]);
});

test("a strip whose shown tab was Customize brings its first chat tab", () => {
  const change = importStrip({ ...strip(), activeTabId: "tab_3" }, freshDesk(), createId);

  expect(panes(imported(freshDesk(), change))).toEqual(["chat_a"]);
});

test("a window saved before panes comes back with one pane, its draft kept by the tab's ID", () => {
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
  const shown = imported(freshDesk(), importStrip(restored ?? strip(), freshDesk(), createId));

  expect(panes(shown)).toEqual(["new"]);
  expect(listDraftPanes(shown.layout)).toEqual([
    { pane: expect.any(String), draft: "tab_b", startedAt: 5 },
  ]);
});
