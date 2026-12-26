import { expect, test } from "vitest";
import { applyDeskOps } from "../layout/desk.ts";
import type { Desk, DeskOp, DeskTab } from "../layout/desk.ts";
import { focusedPane, listPanes } from "../layout/tree.ts";
import { EMPTY_PRESENTATION, windowLayout } from "./chat-layout.ts";
import { reduceChatLayout } from "./chat-layout-ops.ts";
import type {
  ChatLayoutAction,
  ChatPane,
  DraftedPane,
  LayoutSource,
  WindowLayout,
} from "./chat-layout.ts";

function counter(): () => string {
  let next = 0;

  return () => `n${String((next += 1))}`;
}

const chat = (id: string): ChatPane => ({ kind: "chat", chat: id });

const draft = (id: string): ChatPane => ({ kind: "draft", draft: id, started_at: 1 });

function single(content: ChatPane): DeskTab {
  return { id: "a", preview: false, layout: { root: { kind: "pane", id: "p1", content } } };
}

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

function source(tab: DeskTab, focus: readonly string[] = []): LayoutSource {
  const desk: Desk = { id: "desk_main", label: "Main", revision: 3, tabs: [tab], benches: [] };

  return { desk, local: { ...EMPTY_PRESENTATION, focus } };
}

function step(
  from: LayoutSource,
  action: ChatLayoutAction,
  drafted?: DraftedPane,
): { readonly ops: readonly DeskOp[]; readonly next: LayoutSource } {
  const change = reduceChatLayout(from, action, counter(), drafted);
  const result = applyDeskOps(from.desk, change.ops);

  if (result.kind === "error") throw new Error(`The desk refused ${result.code}`);

  return { ops: change.ops, next: { desk: result.desk, local: change.local } };
}

function shown(state: LayoutSource): WindowLayout {
  const layout = windowLayout(state);

  if (layout === undefined) throw new Error("No layout shows");

  return layout;
}

const panes = (state: LayoutSource): readonly string[] =>
  listPanes(shown(state).layout.root).map((pane) =>
    pane.content.kind === "chat" ? pane.content.chat : `new ${pane.content.draft}`,
  );

const focused = (state: LayoutSource): string => focusedPane(shown(state).layout).id;

const openChat = (chatId: string): ChatLayoutAction => ({
  kind: "open",
  place: { kind: "chat", chatId },
});

const NEW_CHAT: ChatLayoutAction = { kind: "open", place: { kind: "blank" } };

test("the window shows its desk's first tab, and nothing while the desk has none", () => {
  const state = source(single(chat("chat_a")));

  expect(shown(state).tabId).toBe("a");
  expect(windowLayout({ ...state, desk: { ...state.desk, tabs: [] } })).toBeUndefined();
});

test("a chat opens in place of the focused pane, whatever it showed", () => {
  const { ops, next } = step(
    source(pair(chat("chat_1"), chat("chat_2")), ["p2"]),
    openChat("chat_x"),
  );

  expect(ops).toEqual([
    { kind: "pane.replace", layout: { tab: "a" }, pane: "p2", content: chat("chat_x") },
  ]);
  expect(panes(next)).toEqual(["chat_1", "chat_x"]);
  expect(focused(next)).toBe("p2");
  expect(next.desk.tabs).toHaveLength(1);
});

test("a chat a pane already shows takes the focus there, and nothing goes to the desk", () => {
  const { ops, next } = step(
    source(pair(chat("chat_1"), chat("chat_2")), ["p2"]),
    openChat("chat_1"),
  );

  expect(ops).toEqual([]);
  expect(focused(next)).toBe("p1");
  expect(panes(next)).toEqual(["chat_1", "chat_2"]);
});

test("chats opened one after another take the same pane, and the first comes back to it", () => {
  const start = source(pair(chat("chat_parent"), chat("chat_z")), ["p1"]);
  const end = ["chat_a", "chat_grandchild", "chat_parent"].reduce(
    (state, id) => step(state, openChat(id)).next,
    start,
  );

  expect(panes(end)).toEqual(["chat_parent", "chat_z"]);
  expect(focused(end)).toBe("p1");
});

test("a chat in a pane folded away or behind a zoom unfolds it to take the focus", () => {
  const base = pair(chat("chat_1"), chat("chat_2"));
  const zoomed: DeskTab = { ...base, layout: { ...base.layout, zoom: "p2" } };
  const { ops, next } = step(source(zoomed, ["p2"]), openChat("chat_1"));

  expect(ops).toEqual([{ kind: "pane.activate", layout: { tab: "a" }, pane: "p1" }]);
  expect(focused(next)).toBe("p1");
});

test("New Chat takes the pane that holds an untouched New Chat, the focused one first", () => {
  const blank = step(source(pair(chat("chat_1"), draft("d")), ["p1"]), NEW_CHAT);

  expect(blank.ops).toEqual([]);
  expect(focused(blank.next)).toBe("p2");

  const both = step(source(pair(draft("d1"), draft("d2")), ["p2"]), NEW_CHAT);

  expect(both.ops).toEqual([]);
  expect(focused(both.next)).toBe("p2");
});

test("New Chat turns the focused pane into a New Chat when none is untouched, the chat staying in the sidebar", () => {
  const { ops, next } = step(source(single(chat("chat_a"))), NEW_CHAT);

  expect(ops).toEqual([
    {
      kind: "pane.replace",
      layout: { tab: "a" },
      pane: "p1",
      content: { kind: "draft", draft: "n1", started_at: expect.any(Number) },
    },
  ]);
  expect(panes(next)).toEqual(["new n1"]);
});

test("a New Chat holding typed text isn't taken: New Chat opens a fresh one in the focused pane", () => {
  const typed: DraftedPane = (id) => id === "d";
  const { ops } = step(source(pair(chat("chat_1"), draft("d")), ["p1"]), NEW_CHAT, typed);

  expect(ops).toEqual([
    {
      kind: "pane.replace",
      layout: { tab: "a" },
      pane: "p1",
      content: { kind: "draft", draft: "n1", started_at: expect.any(Number) },
    },
  ]);
});

test("a kept draft no pane shows opens in the focused pane, and one a pane shows takes the focus", () => {
  const place = { kind: "draft", draft: "kept", startedAt: 9 } as const;
  const opened = step(source(single(chat("chat_a"))), { kind: "open", place });

  expect(opened.ops).toEqual([
    {
      kind: "pane.replace",
      layout: { tab: "a" },
      pane: "p1",
      content: { kind: "draft", draft: "kept", started_at: 9 },
    },
  ]);

  const there = step(source(pair(chat("chat_1"), draft("kept")), ["p1"]), {
    kind: "open",
    place,
  });

  expect(there.ops).toEqual([]);
  expect(focused(there.next)).toBe("p2");
});

test("Close Pane closes a pane while another is left, and the last pane stays", () => {
  const two = step(source(pair(chat("chat_1"), chat("chat_2"))), {
    kind: "close-pane",
    pane: "p2",
  });

  expect(two.ops).toEqual([{ kind: "pane.close", layout: { tab: "a" }, pane: "p2" }]);
  expect(panes(two.next)).toEqual(["chat_1"]);
  expect(step(two.next, { kind: "close-pane", pane: "p1" }).ops).toEqual([]);
});

test("a pane sent to a new window closes here, and the last one turns into a New Chat", () => {
  const two = step(source(pair(chat("chat_1"), chat("chat_2"))), {
    kind: "detach-pane",
    pane: "p2",
  });

  expect(two.ops).toEqual([{ kind: "pane.close", layout: { tab: "a" }, pane: "p2" }]);

  const alone = step(two.next, { kind: "detach-pane", pane: "p1" });

  expect(alone.ops.map((op) => op.kind)).toEqual(["pane.replace"]);
  expect(panes(alone.next)).toEqual(["new n1"]);
});

test("a New Chat holding typed text stays when it is sent to a new window", () => {
  const start = source(pair(draft("d"), chat("chat_2")));

  expect(step(start, { kind: "detach-pane", pane: "p1" }, (id) => id === "d").ops).toEqual([]);
  expect(step(start, { kind: "detach-pane", pane: "p1" }).ops).toEqual([
    { kind: "pane.close", layout: { tab: "a" }, pane: "p1" },
  ]);
});

test("focus stays on this device unless it unfolds or unzooms the desk's tree", () => {
  const start = step(source(single(chat("chat_a"))), {
    kind: "drop-chat",
    chatId: "chat_b",
    pane: "p1",
    edge: "end",
  }).next;
  const added = listPanes(shown(start).layout.root).find((pane) => pane.id !== "p1")?.id ?? "";

  expect(start.local.focus[0]).toBe(added);
  const focus = step(start, { kind: "pane", action: { kind: "focus", pane: "p1" } });

  expect(focus.ops).toEqual([]);
  expect(focus.next.local.focus[0]).toBe("p1");

  const zoomed = step(start, { kind: "pane", action: { kind: "zoom", pane: added } });

  expect(zoomed.ops).toEqual([{ kind: "pane.zoom", layout: { tab: "a" }, pane: added }]);

  const away = step(zoomed.next, { kind: "pane", action: { kind: "focus", pane: "p1" } });

  expect(away.ops).toEqual([{ kind: "pane.activate", layout: { tab: "a" }, pane: "p1" }]);
  expect(away.next.desk.tabs[0]?.layout.zoom).toBeUndefined();
});

test("resize, collapse and move from the pane layout go to the desk", () => {
  const start = source(pair(chat("chat_1"), chat("chat_2")));

  expect(
    step(start, { kind: "pane", action: { kind: "resize", split: "s", sizes: [2, 1] } }).ops,
  ).toEqual([{ kind: "pane.resize", layout: { tab: "a" }, split: "s", sizes: [2, 1] }]);
  expect(
    step(start, { kind: "pane", action: { kind: "collapse", node: "p1", collapsed: true } }).ops,
  ).toEqual([{ kind: "pane.collapse", layout: { tab: "a" }, node: "p1", collapsed: true }]);

  const moved = step(start, {
    kind: "pane",
    action: { kind: "move", pane: "p2", place: { kind: "beside", target: "p1", edge: "top" } },
  });

  expect(moved.ops).toEqual([
    {
      kind: "pane.move",
      layout: { tab: "a" },
      pane: "p2",
      place: { kind: "beside", target: "p1", edge: "top" },
    },
  ]);
  expect(moved.next.desk.tabs[0]?.layout.root).toMatchObject({
    kind: "split",
    direction: "column",
  });
});

test("a New Chat turns into the chat it created in place, even when another pane has the focus", () => {
  const { ops } = step(source(pair(draft("d"), chat("chat_2")), ["p2"]), {
    kind: "pane",
    action: { kind: "replace", pane: "p1", content: chat("chat_new") },
  });

  expect(ops).toEqual([
    { kind: "pane.replace", layout: { tab: "a" }, pane: "p1", content: chat("chat_new") },
  ]);
});

test("a pane header's split opens New Chat beside that pane, and one beside a pane that isn't there changes nothing", () => {
  const start = source(pair(chat("chat_1"), chat("chat_2")));

  expect(step(start, { kind: "split", edge: "bottom", pane: "p2" }).ops).toEqual([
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
  expect(step(start, { kind: "split", edge: "end", pane: "gone" }).ops).toEqual([]);
});
