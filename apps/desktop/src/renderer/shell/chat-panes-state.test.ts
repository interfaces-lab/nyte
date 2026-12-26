import { expect, test } from "vitest";
import { applyDeskOps } from "../layout/desk.ts";
import type { Desk, DeskOp } from "../layout/desk.ts";
import { focusedPane, listPanes } from "../layout/tree.ts";
import { EMPTY_PRESENTATION, resolveLayoutShortcut, windowLayout } from "./chat-layout.ts";
import { reduceChatLayout } from "./chat-layout-ops.ts";
import type { ChatLayoutAction, ChatPane, LayoutSource, WindowLayout } from "./chat-layout.ts";

let ids = 0;
const createId = (): string => `id_${String((ids += 1))}`;

function start(
  content: ChatPane = { kind: "draft", draft: "draft_a", started_at: 1 },
): LayoutSource {
  const desk: Desk = {
    id: "desk_main",
    label: "Main",
    revision: 1,
    tabs: [
      { id: "tab_a", preview: false, layout: { root: { kind: "pane", id: "pane_a", content } } },
    ],
    benches: [],
  };

  return { desk, local: EMPTY_PRESENTATION };
}

function step(
  source: LayoutSource,
  action: ChatLayoutAction,
): { source: LayoutSource; ops: readonly DeskOp[] } {
  const change = reduceChatLayout(source, action, createId);
  const result = applyDeskOps(source.desk, change.ops);

  if (result.kind === "error") throw new Error(`The desk refused ${result.code}`);

  return { source: { desk: result.desk, local: change.local }, ops: change.ops };
}

function run(source: LayoutSource, ...actions: ChatLayoutAction[]): LayoutSource {
  return actions.reduce((current, action) => step(current, action).source, source);
}

function shownLayout(source: LayoutSource): WindowLayout {
  const shown = windowLayout(source);

  if (shown === undefined) throw new Error("No layout shows");

  return shown;
}

function shown(source: LayoutSource): readonly string[] {
  return listPanes(shownLayout(source).layout.root).map((pane) =>
    pane.content.kind === "chat" ? pane.content.chat : "new",
  );
}

const focus = (source: LayoutSource) => focusedPane(shownLayout(source).layout);

const withChat = (): LayoutSource =>
  run(start(), { kind: "open", place: { kind: "chat", chatId: "chat_a" } });

test("Split adds a New Chat pane beside the focused one, with its own draft, and focuses it", () => {
  const { source, ops } = step(withChat(), { kind: "split", edge: "end" });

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
  expect(shown(source)).toEqual(["chat_a", "new"]);
  expect(focus(source).content.kind).toBe("draft");
});

test("the window takes at most six chat panes, and a seventh split sends nothing", () => {
  const full = run(
    withChat(),
    ...Array.from({ length: 5 }, (): ChatLayoutAction => ({ kind: "split", edge: "end" })),
  );

  expect(shown(full)).toHaveLength(6);
  expect(step(full, { kind: "split", edge: "end" }).ops).toEqual([]);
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
  expect(shown(beside.source)).toEqual(["chat_a", "chat_b"]);
  expect(focus(beside.source).content).toEqual({ kind: "chat", chat: "chat_b" });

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
  expect(shown(replaced.source)).toEqual(["chat_c"]);
});

test("a chat dropped on the centre of another pane swaps the two", () => {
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
  expect(shown(source)).toEqual(["chat_b", "chat_a"]);
  expect(focus(source).id).toBe("pane_a");
});

test("⌘D splits to the right and ⌘⇧D splits down; ⌘1 does nothing", () => {
  const key = {
    code: "KeyD",
    metaKey: true,
    ctrlKey: false,
    altKey: false,
    defaultPrevented: false,
    isComposing: false,
  };

  expect(resolveLayoutShortcut({ ...key, shiftKey: false }, true)).toEqual({
    kind: "split",
    edge: "end",
  });
  expect(resolveLayoutShortcut({ ...key, shiftKey: true }, true)).toEqual({
    kind: "split",
    edge: "bottom",
  });
  expect(resolveLayoutShortcut({ ...key, code: "Digit1", shiftKey: false }, true)).toBeUndefined();
});
