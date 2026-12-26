// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@nyte-ai/ui/context-menu";
import { MotionGlobalConfig } from "motion/react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test } from "vitest";
import { chatMenu, ChatMenuItems } from "../sidebar/chat-menu.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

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
          const menu = chatMenu(row, "done");

          return (
            <ContextMenu key={row.id}>
              <ContextMenuTrigger render={<span data-pane-title />}>{row.title}</ContextMenuTrigger>
              <ContextMenuContent aria-label={`${row.title} actions`}>
                <ChatMenuItems
                  title={row.title}
                  chat={menu}
                  onPin={() => pinned.push(row.id)}
                  onRename={() => undefined}
                  onFork={undefined}
                  onSettle={undefined}
                  onArchive={() => undefined}
                  onDelete={() => undefined}
                />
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
