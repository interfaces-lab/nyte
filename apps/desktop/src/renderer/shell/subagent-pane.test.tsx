// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@nyte-ai/ui/context-menu";
import { MotionGlobalConfig } from "motion/react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test } from "vitest";
import { applyDeskOps } from "../layout/desk.ts";
import type { Desk, DeskTab } from "../layout/desk.ts";
import { focusedPane, listPanes } from "../layout/tree.ts";
import { reduceChatLayout } from "./chat-layout-ops.ts";
import { EMPTY_PRESENTATION, paneMenu, windowLayout } from "./chat-layout.ts";
import type { ChatLayoutAction, LayoutSource } from "./chat-layout.ts";
import { PaneMenuItems } from "./pane-menu.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

function split(left: IdChat, right: IdChat): DeskTab {
  return {
    id: "tab",
    preview: false,
    layout: {
      root: {
        kind: "split",
        id: "s",
        direction: "row",
        children: [
          { node: { kind: "pane", id: "p1", content: { kind: "chat", chat: left } }, size: 1 },
          { node: { kind: "pane", id: "p2", content: { kind: "chat", chat: right } }, size: 1 },
        ],
      },
    },
  };
}

function source(tab: DeskTab, focus: readonly string[]): LayoutSource {
  const desk: Desk = { id: "desk_main", label: "Main", revision: 3, tabs: [tab], benches: [] };

  return { desk, local: { ...EMPTY_PRESENTATION, focus } };
}

let ids = 0;

function run(from: LayoutSource, ...actions: readonly ChatLayoutAction[]): LayoutSource {
  return actions.reduce((current, action) => {
    const change = reduceChatLayout(current, action, () => `n${String((ids += 1))}`);
    const result = applyDeskOps(current.desk, change.ops);

    if (result.kind === "error") throw new Error(`The desk refused ${result.code}`);

    return { desk: result.desk, local: change.local };
  }, from);
}

function openChild(chatId: IdChat): ChatLayoutAction {
  return { kind: "open", place: { kind: "chat", chatId } };
}

function panes(state: LayoutSource): readonly string[] {
  const shown = windowLayout(state);

  if (shown === undefined) return [];
  const focused = focusedPane(shown.layout).id;

  return listPanes(shown.layout.root).map((pane) =>
    [
      pane.content.kind === "chat" ? pane.content.chat : "new",
      ...(pane.id === focused ? ["focused"] : []),
    ].join(" "),
  );
}

test("a subagent opens in place of the focused pane, its parent's, like any chat", () => {
  const opened = run(source(split("chat_parent", "chat_z"), ["p1"]), openChild("chat_a"));

  expect(panes(opened)).toEqual(["chat_a focused", "chat_z"]);
  expect(opened.desk.tabs).toHaveLength(1);
});

test("the next subagent takes the same pane, so looking at agents leaves nothing behind", () => {
  const first = run(source(split("chat_parent", "chat_z"), ["p1"]), openChild("chat_a"));
  const nested = run(first, openChild("chat_grandchild"), openChild("chat_parent"));

  expect(panes(nested)).toEqual(["chat_parent focused", "chat_z"]);
});

test("a subagent another pane shows already takes the focus there, and the parent's pane stays", () => {
  const start = source(split("chat_parent", "chat_a"), ["p1"]);
  const change = reduceChatLayout(start, openChild("chat_a"), () => "unused");

  expect(change.ops).toEqual([]);
  expect(panes({ desk: start.desk, local: change.local })).toEqual([
    "chat_parent",
    "chat_a focused",
  ]);
});

const PARENT: ChatsRow = {
  id: "chat_parent",
  title: "Audit the transcript",
  created_at: "2026-12-11T10:00:00Z",
  updated_at: "2026-12-11T10:05:00Z",
  sequence: "1",
};

const CHILD: ChatsRow = { ...PARENT, id: "chat_a", title: "Map legacy tokens", parent: PARENT.id };

const mounted: (() => void)[] = [];

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  MotionGlobalConfig.skipAnimations = true;
});

afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
  document.body.replaceChildren();
});

async function pinItem(title: string): Promise<HTMLElement> {
  const trigger = [...document.querySelectorAll<HTMLElement>("[data-pane-title]")].find(
    (candidate) => candidate.textContent === title,
  );

  act(() => {
    trigger?.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }),
    );
  });

  for (let turn = 0; turn < 5; turn += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  const item = [
    ...document.querySelectorAll<HTMLElement>(`[aria-label="${title} actions"] [role="menuitem"]`),
  ].find((candidate) => candidate.textContent === "Pin Chat");

  if (item === undefined) throw new Error(`no Pin Chat for ${title}`);

  return item;
}

test("a subagent's pane title offers Pin Chat switched off, with the reason, and its parent's can be pinned", async () => {
  const pinned: IdChat[] = [];
  const container = document.createElement("div");
  const root = createRoot(container);

  document.body.append(container);
  mounted.push(() => act(() => root.unmount()));
  act(() =>
    root.render(
      <>
        {[PARENT, CHILD].map((row) => {
          const menu = paneMenu(row);

          return (
            <ContextMenu key={row.id}>
              <ContextMenuTrigger render={<span data-pane-title />}>{row.title}</ContextMenuTrigger>
              <ContextMenuContent aria-label={`${row.title} actions`}>
                {menu !== undefined && (
                  <PaneMenuItems
                    title={row.title}
                    chat={menu}
                    onPinChat={(chatId) => pinned.push(chatId)}
                    onRename={() => undefined}
                    onForkChat={() => undefined}
                  />
                )}
              </ContextMenuContent>
            </ContextMenu>
          );
        })}
      </>,
    ),
  );

  const child = await pinItem(CHILD.title);

  expect(child.getAttribute("aria-disabled")).toBe("true");
  expect(child.title).toBe("Subagent chats can't be pinned");
  act(() => child.click());
  expect(pinned).toEqual([]);

  const parent = await pinItem(PARENT.title);

  expect(parent.getAttribute("aria-disabled")).not.toBe("true");
  expect(parent.title).toBe("");
  act(() => parent.click());
  expect(pinned).toEqual([PARENT.id]);
});
