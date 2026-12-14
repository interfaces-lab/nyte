// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import { MotionGlobalConfig } from "motion/react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test } from "vitest";
import { applyDeskOps } from "../layout/desk.ts";
import type { Desk, DeskTab } from "../layout/desk.ts";
import { reduceTabs } from "./tab-ops.ts";
import { buildTabItems, EMPTY_PRESENTATION, tabPlace, windowTabs } from "./tab-state.ts";
import type { TabAction, TabsSource } from "./tab-state.ts";
import { TabStrip } from "./tab-strip.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

function tab(id: string, chat: IdChat, preview = false): DeskTab {
  return {
    id,
    preview,
    layout: { root: { kind: "pane", id: `p-${id}`, content: { kind: "chat", chat } } },
  };
}

function source(tabs: readonly DeskTab[], activeTabId: string): TabsSource {
  const desk: Desk = { id: "desk_main", label: "Main", revision: 3, tabs, benches: [] };

  return { desk, local: { ...EMPTY_PRESENTATION, activeTabId } };
}

let ids = 0;

function run(from: TabsSource, ...actions: readonly TabAction[]): TabsSource {
  return actions.reduce((current, action) => {
    const change = reduceTabs(current, action, () => `n${String((ids += 1))}`);
    const result = applyDeskOps(current.desk, change.ops);

    if (result.kind === "error") throw new Error(`The desk refused ${result.code}`);

    return { desk: result.desk, local: change.local };
  }, from);
}

function openChild(chatId: IdChat): TabAction {
  return { kind: "open", place: { kind: "chat", chatId }, intent: "next-to-parent" };
}

function strip(state: TabsSource): readonly string[] {
  const { tabs, activeTabId } = windowTabs(state);

  return tabs.map((entry) => {
    const place = tabPlace(entry);

    return [
      place.kind === "chat" ? place.chatId : place.kind,
      ...(entry.preview ? ["preview"] : []),
      ...(entry.id === activeTabId ? ["shown"] : []),
    ].join(" ");
  });
}

test("a subagent opens as the preview tab right after its parent's tab, and the parent's tab is kept", () => {
  const opened = run(
    source([tab("p", "chat_parent", true), tab("z", "chat_z")], "p"),
    openChild("chat_a"),
  );

  expect(strip(opened)).toEqual(["chat_parent", "chat_a preview shown", "chat_z"]);
});

test("the next subagent takes the one preview tab, so looking at agents leaves no tabs behind", () => {
  const first = run(
    source([tab("p", "chat_parent"), tab("z", "chat_z")], "p"),
    openChild("chat_a"),
  );
  const second = run(first, { kind: "activate-tab", tabId: "p" }, openChild("chat_b"));

  expect(strip(second)).toEqual(["chat_parent", "chat_b preview shown", "chat_z"]);
  expect(second.local.closed).toEqual([]);

  const far = run(
    source([tab("p", "chat_parent"), tab("z", "chat_z"), tab("o", "chat_other", true)], "p"),
    openChild("chat_a"),
  );

  expect(strip(far)).toEqual(["chat_parent", "chat_a preview shown", "chat_z"]);
});

test("a subagent opened from a subagent keeps that one's tab and previews after it", () => {
  const nested = run(
    source([tab("p", "chat_parent"), tab("z", "chat_z")], "p"),
    openChild("chat_a"),
    openChild("chat_grandchild"),
  );

  expect(strip(nested)).toEqual([
    "chat_parent",
    "chat_a",
    "chat_grandchild preview shown",
    "chat_z",
  ]);
});

test("a subagent whose tab is open already is shown there, and its parent's tab stays as it was", () => {
  const start = source([tab("p", "chat_parent", true), tab("a", "chat_a")], "p");
  const change = reduceTabs(start, openChild("chat_a"), () => "unused");

  expect(change.ops).toEqual([]);
  expect(strip({ desk: start.desk, local: change.local })).toEqual([
    "chat_parent preview",
    "chat_a shown",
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
  const trigger = [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find(
    (candidate) => candidate.textContent === title,
  )?.parentElement;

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
    ...document.querySelectorAll<HTMLElement>(
      `[aria-label="${title} tab actions"] [role="menuitem"]`,
    ),
  ].find((candidate) => candidate.textContent === "Pin Chat");

  if (item === undefined) throw new Error(`no Pin Chat for ${title}`);

  return item;
}

test("a subagent's tab offers Pin Chat switched off, with the reason, and its parent's can be pinned", async () => {
  const state = windowTabs(source([tab("p", PARENT.id), tab("a", CHILD.id, true)], "a"));
  const pinned: IdChat[] = [];
  const container = document.createElement("div");
  const root = createRoot(container);

  document.body.append(container);
  mounted.push(() => act(() => root.unmount()));
  act(() =>
    root.render(
      <TabStrip
        tabs={buildTabItems(state, [PARENT, CHILD])}
        activeTabId={state.activeTabId}
        mac
        onActivate={() => undefined}
        onClose={() => undefined}
        onCloseOthers={() => undefined}
        onCloseRight={() => undefined}
        onMoveTab={() => undefined}
        onKeep={() => undefined}
        onNewTab={() => undefined}
        onPinChat={(chatId) => pinned.push(chatId)}
        onRenameChat={() => undefined}
        onForkChat={() => undefined}
      />,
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
