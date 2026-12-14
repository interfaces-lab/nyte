import { expect, test } from "vitest";
import { applyDeskOps } from "../layout/desk.ts";
import type { Desk, DeskOp, DeskTab } from "../layout/desk.ts";
import { listPanes } from "../layout/tree.ts";
import { EMPTY_PRESENTATION, windowTabs } from "./tab-state.ts";
import { reduceTabs } from "./tab-ops.ts";
import type { ChatPane, TabAction, TabsSource } from "./tab-state.ts";

function counter(): () => string {
  let next = 0;

  return () => `n${String((next += 1))}`;
}

function tab(id: string, content: ChatPane, preview = false): DeskTab {
  return { id, preview, layout: { root: { kind: "pane", id: `p-${id}`, content } } };
}

const chat = (id: string): ChatPane => ({ kind: "chat", chat: id });

const draft = (id: string): ChatPane => ({ kind: "draft", draft: id, started_at: 1 });

function source(tabs: readonly DeskTab[], activeTabId = tabs[0]?.id ?? ""): TabsSource {
  const desk: Desk = { id: "desk_main", label: "Main", revision: 3, tabs, benches: [] };

  return { desk, local: { ...EMPTY_PRESENTATION, activeTabId } };
}

function step(
  from: TabsSource,
  action: TabAction,
  createId = counter(),
): { readonly ops: readonly DeskOp[]; readonly next: TabsSource } {
  const change = reduceTabs(from, action, createId);
  const result = applyDeskOps(from.desk, change.ops);

  if (result.kind === "error") throw new Error(`The desk refused ${result.code}`);

  return { ops: change.ops, next: { desk: result.desk, local: change.local } };
}

const listChats = (desk: Desk): readonly (readonly string[])[] =>
  desk.tabs.map((entry) =>
    listPanes(entry.layout.root).map((pane) =>
      pane.content.kind === "chat" ? pane.content.chat : "new",
    ),
  );

test("a preview opens in the empty New Chat tab, in place, marked preview", () => {
  const { ops, next } = step(source([tab("a", draft("d"))]), {
    kind: "open",
    place: { kind: "chat", chatId: "chat_x" },
    intent: "preview",
  });

  expect(ops).toEqual([
    { kind: "pane.replace", layout: { tab: "a" }, pane: "p-a", content: chat("chat_x") },
    { kind: "tab.set", tab: "a", preview: true },
  ]);
  expect(next.desk.tabs).toEqual([{ ...tab("a", chat("chat_x")), preview: true }]);
});

test("the next preview takes the preview tab's pane, and a preview beside a kept tab opens after it", () => {
  const start = source([tab("a", chat("chat_a")), tab("b", chat("chat_b"), true)], "a");
  const replaced = step(start, {
    kind: "open",
    place: { kind: "chat", chatId: "chat_c" },
    intent: "preview",
  });

  expect(replaced.ops).toEqual([
    { kind: "pane.replace", layout: { tab: "b" }, pane: "p-b", content: chat("chat_c") },
  ]);
  expect(windowTabs(replaced.next).activeTabId).toBe("b");

  const fresh = step(source([tab("a", chat("chat_a")), tab("z", chat("chat_z"))], "a"), {
    kind: "open",
    place: { kind: "chat", chatId: "chat_c" },
    intent: "preview",
  });

  expect(fresh.ops).toEqual([
    {
      kind: "tab.open",
      new_tab: {
        id: "n1",
        preview: true,
        layout: { root: { kind: "pane", id: "n2", content: chat("chat_c") } },
      },
      index: 1,
    },
  ]);
  expect(listChats(fresh.next.desk)).toEqual([["chat_a"], ["chat_c"], ["chat_z"]]);
});

test("permanent opens a tab after the active one; background opens it without showing it", () => {
  const start = source([tab("a", chat("chat_a")), tab("z", chat("chat_z"))], "a");
  const permanent = step(start, {
    kind: "open",
    place: { kind: "chat", chatId: "chat_c" },
    intent: "permanent",
  });

  expect(permanent.ops).toEqual([
    {
      kind: "tab.open",
      new_tab: {
        id: "n1",
        preview: false,
        layout: { root: { kind: "pane", id: "n2", content: chat("chat_c") } },
      },
      index: 1,
    },
  ]);
  expect(windowTabs(permanent.next).activeTabId).toBe("n1");

  const background = step(start, {
    kind: "open",
    place: { kind: "chat", chatId: "chat_c" },
    intent: "background",
  });

  expect(background.ops.map((op) => op.kind)).toEqual(["tab.open"]);
  expect(windowTabs(background.next).activeTabId).toBe("a");
});

test("here puts the chat in the focused pane and keeps the tab", () => {
  const { ops } = step(source([tab("a", chat("chat_a"), true)]), {
    kind: "open",
    place: { kind: "chat", chatId: "chat_c" },
    intent: "here",
  });

  expect(ops).toEqual([
    { kind: "pane.replace", layout: { tab: "a" }, pane: "p-a", content: chat("chat_c") },
    { kind: "tab.set", tab: "a", preview: false },
  ]);
});

test("opening a chat the desk shows anywhere focuses its pane, and permanent keeps its preview tab", () => {
  const start = source([tab("a", chat("chat_a")), tab("b", chat("chat_b"), true)], "a");
  const { ops, next } = step(start, {
    kind: "open",
    place: { kind: "chat", chatId: "chat_b" },
    intent: "permanent",
  });

  expect(ops).toEqual([{ kind: "tab.set", tab: "b", preview: false }]);
  expect(windowTabs(next).activeTabId).toBe("b");
  expect(windowTabs(next).recent).toEqual(["a"]);
});

test("New Tab opens a New Chat at the end, and Keep Open clears the preview", () => {
  const start = source([tab("a", chat("chat_a")), tab("b", chat("chat_b"), true)], "a");
  const created = step(start, { kind: "new-tab" });

  expect(created.ops).toEqual([
    {
      kind: "tab.open",
      new_tab: {
        id: "n2",
        preview: false,
        layout: {
          root: {
            kind: "pane",
            id: "n3",
            content: { kind: "draft", draft: "n1", started_at: expect.any(Number) },
          },
        },
      },
    },
  ]);
  expect(step(start, { kind: "keep-tab", tabId: "b" }).ops).toEqual([
    { kind: "tab.set", tab: "b", preview: false },
  ]);
  expect(step(start, { kind: "keep-tab", tabId: "a" }).ops).toEqual([]);
});

test("closing the last tab opens a New Chat in the same batch, so the desk is never empty", () => {
  const { ops, next } = step(source([tab("a", chat("chat_a"))]), { kind: "close-tab", tabId: "a" });

  expect(ops.map((op) => op.kind)).toEqual(["tab.close", "tab.open"]);
  expect(next.desk.tabs).toHaveLength(1);
  expect(windowTabs(next).activeTabId).toBe(next.desk.tabs[0]?.id);
  expect(windowTabs(next).closed.map((entry) => entry.tab.id)).toEqual(["a"]);
});

test("an untouched New Chat tab closes without a place in Reopen", () => {
  const { next } = step(source([tab("a", chat("chat_a")), tab("b", draft("d"))], "b"), {
    kind: "close-tab",
    tabId: "b",
  });

  expect(windowTabs(next).closed).toEqual([]);
  expect(windowTabs(next).activeTabId).toBe("a");
});

test("Reopen leaves out a chat that opened elsewhere since, and gives taken IDs new ones", () => {
  const split: DeskTab = {
    id: "a",
    preview: false,
    layout: {
      root: {
        kind: "split",
        id: "s",
        direction: "row",
        children: [
          { node: { kind: "pane", id: "p1", content: chat("chat_1") }, size: 1 },
          { node: { kind: "pane", id: "p2", content: chat("chat_2") }, size: 1 },
        ],
      },
    },
  };
  const closed = step(source([split, tab("b", chat("chat_b"))], "a"), {
    kind: "close-tab",
    tabId: "a",
  }).next;
  const elsewhere = step(closed, {
    kind: "open",
    place: { kind: "chat", chatId: "chat_2" },
    intent: "here",
  }).next;
  const taken = applyDeskOps(elsewhere.desk, [
    {
      kind: "tab.open",
      new_tab: {
        id: "a",
        preview: false,
        layout: { root: { kind: "pane", id: "p9", content: draft("x") } },
      },
    },
  ]);

  if (taken.kind === "error") throw new Error(taken.code);
  const { ops, next } = step({ desk: taken.desk, local: elsewhere.local }, { kind: "reopen-tab" });
  const reopened = ops[0];

  expect(ops.map((op) => op.kind)).toEqual(["tab.open"]);
  expect(reopened?.kind === "tab.open" && reopened.new_tab.id).not.toBe("a");
  expect(reopened?.kind === "tab.open" && reopened.new_tab.layout.root).toMatchObject({
    kind: "pane",
    content: chat("chat_1"),
  });
  expect(windowTabs(next).activeTabId).toBe(
    reopened?.kind === "tab.open" ? reopened.new_tab.id : "",
  );
});

test("focus stays on this device unless it unfolds or unzooms the desk's tree", () => {
  const start = step(source([tab("a", chat("chat_a"))]), {
    kind: "drop-chat",
    chatId: "chat_b",
    pane: "p-a",
    edge: "end",
  }).next;
  const root = start.desk.tabs[0]?.layout.root;
  const added =
    root === undefined ? "" : (listPanes(root).find((pane) => pane.id !== "p-a")?.id ?? "");

  expect(start.local.focus.get("a")?.[0]).toBe(added);
  const focus = step(start, { kind: "pane", tabId: "a", action: { kind: "focus", pane: "p-a" } });

  expect(focus.ops).toEqual([]);
  expect(focus.next.local.focus.get("a")?.[0]).toBe("p-a");

  const zoomed = step(start, { kind: "pane", tabId: "a", action: { kind: "zoom", pane: added } });

  expect(zoomed.ops).toEqual([{ kind: "pane.zoom", layout: { tab: "a" }, pane: added }]);
  expect(zoomed.next.desk.tabs[0]?.layout.zoom).toBe(added);

  const away = step(zoomed.next, {
    kind: "pane",
    tabId: "a",
    action: { kind: "focus", pane: "p-a" },
  });

  expect(away.ops).toEqual([{ kind: "pane.activate", layout: { tab: "a" }, pane: "p-a" }]);
  expect(away.next.desk.tabs[0]?.layout.zoom).toBeUndefined();
});

test("resize, collapse and move from the pane layout go to the desk", () => {
  const start = step(source([tab("a", chat("chat_a"))]), {
    kind: "drop-chat",
    chatId: "chat_b",
    pane: "p-a",
    edge: "end",
  }).next;
  const root = start.desk.tabs[0]?.layout.root;
  const splitId = root?.kind === "split" ? root.id : "";
  const second = root?.kind === "split" ? root.children[1].node.id : "";

  expect(
    step(start, {
      kind: "pane",
      tabId: "a",
      action: { kind: "resize", split: splitId, sizes: [2, 1] },
    }).ops,
  ).toEqual([{ kind: "pane.resize", layout: { tab: "a" }, split: splitId, sizes: [2, 1] }]);
  expect(
    step(start, {
      kind: "pane",
      tabId: "a",
      action: { kind: "collapse", node: "p-a", collapsed: true },
    }).ops,
  ).toEqual([{ kind: "pane.collapse", layout: { tab: "a" }, node: "p-a", collapsed: true }]);

  const moved = step(start, {
    kind: "pane",
    tabId: "a",
    action: { kind: "move", pane: second, place: { kind: "beside", target: "p-a", edge: "top" } },
  });

  expect(moved.ops).toEqual([
    {
      kind: "pane.move",
      layout: { tab: "a" },
      pane: second,
      place: { kind: "beside", target: "p-a", edge: "top" },
    },
  ]);
  expect(moved.next.desk.tabs[0]?.layout.root).toMatchObject({
    kind: "split",
    direction: "column",
  });
});

test("a New Chat turns into the chat it created in place", () => {
  const { ops } = step(source([tab("a", draft("d"))]), {
    kind: "pane",
    tabId: "a",
    action: { kind: "replace", pane: "p-a", content: chat("chat_new") },
  });

  expect(ops).toEqual([
    { kind: "pane.replace", layout: { tab: "a" }, pane: "p-a", content: chat("chat_new") },
  ]);
});

test("a chat dropped in the centre leaves the tab it showed in, in the same batch", () => {
  const start = source(
    [
      {
        id: "a",
        preview: false,
        layout: {
          root: {
            kind: "split",
            id: "s",
            direction: "row",
            children: [
              { node: { kind: "pane", id: "p1", content: chat("chat_1") }, size: 1 },
              { node: { kind: "pane", id: "p2", content: chat("chat_2") }, size: 1 },
            ],
          },
        },
      },
      {
        id: "b",
        preview: false,
        layout: {
          root: {
            kind: "split",
            id: "t",
            direction: "row",
            children: [
              { node: { kind: "pane", id: "q1", content: chat("chat_x") }, size: 1 },
              { node: { kind: "pane", id: "q2", content: chat("chat_y") }, size: 1 },
            ],
          },
        },
      },
    ],
    "a",
  );
  const { ops, next } = step(start, {
    kind: "drop-chat",
    chatId: "chat_x",
    pane: "p2",
    edge: "center",
  });

  expect(ops).toEqual([
    { kind: "pane.close", layout: { tab: "b" }, pane: "q1" },
    { kind: "pane.replace", layout: { tab: "a" }, pane: "p2", content: chat("chat_x") },
  ]);
  expect(listChats(next.desk)).toEqual([["chat_1", "chat_x"], ["chat_y"]]);
});

function pair(first: ChatPane, second: ChatPane): DeskTab {
  return {
    id: "a",
    preview: false,
    layout: {
      root: {
        kind: "split",
        id: "s",
        direction: "row",
        children: [
          { node: { kind: "pane", id: "p1", content: first }, size: 1 },
          { node: { kind: "pane", id: "p2", content: second }, size: 1 },
        ],
      },
    },
  };
}

test("a pane header's split opens New Chat beside that pane, not the focused one", () => {
  const { ops } = step(source([pair(chat("chat_1"), chat("chat_2"))]), {
    kind: "split",
    edge: "bottom",
    pane: "p2",
  });

  expect(ops).toEqual([
    {
      kind: "pane.open",
      layout: { tab: "a" },
      new_pane: {
        id: "n2",
        content: { kind: "draft", draft: "n1", started_at: expect.any(Number) },
      },
      place: { kind: "beside", target: "p2", edge: "bottom" },
    },
  ]);
});

test("a split beside a pane that isn't there changes nothing", () => {
  expect(
    reduceTabs(
      source([pair(chat("chat_1"), chat("chat_2"))]),
      { kind: "split", edge: "end", pane: "gone" },
      counter(),
    ).ops,
  ).toEqual([]);
});

test("a pane sent to a new window closes here and Reopen doesn't bring it back", () => {
  const start = source([pair(chat("chat_1"), chat("chat_2")), tab("b", chat("chat_b"))], "a");
  const { ops, next } = step(start, { kind: "detach-pane", tabId: "a", pane: "p2" });

  expect(ops).toEqual([{ kind: "pane.close", layout: { tab: "a" }, pane: "p2" }]);
  expect(listChats(next.desk)).toEqual([["chat_1"], ["chat_b"]]);

  const alone = step(next, { kind: "detach-pane", tabId: "a", pane: "p1" }).next;

  expect(listChats(alone.desk)).toEqual([["chat_b"]]);
  expect(alone.local.closed).toEqual([]);
});

test("a New Chat with a draft stays when it is sent to a new window", () => {
  const start = source([pair(draft("d"), chat("chat_2"))]);

  expect(
    reduceTabs(
      start,
      { kind: "detach-pane", tabId: "a", pane: "p1" },
      counter(),
      (id) => id === "d",
    ).ops,
  ).toEqual([]);
  expect(
    reduceTabs(start, { kind: "detach-pane", tabId: "a", pane: "p1" }, counter(), () => false).ops,
  ).toEqual([{ kind: "pane.close", layout: { tab: "a" }, pane: "p1" }]);
});
