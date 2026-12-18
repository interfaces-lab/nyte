// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { Sidebar } from "./sidebar.tsx";

const ROW: ChatsRow = {
  id: "chat_hovered",
  title: "Hovered chat",
  created_at: "2026-12-11T10:00:00.000Z",
  updated_at: "2026-12-11T10:00:05.000Z",
  sequence: "1",
};

const unmounts: (() => void)[] = [];

afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount();
  vi.useRealTimers();
});

function sidebar(warmed: IdChat[]): Element {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);

  unmounts.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  act(() =>
    root.render(
      <Sidebar
        chats={[ROW]}
        mac
        onNewChat={() => undefined}
        onOpenSearch={() => undefined}
        onOpenFolder={() => undefined}
        onSelectChat={() => undefined}
        onWarmChat={(chatId) => warmed.push(chatId)}
        onSelectDraft={() => undefined}
        onDeleteDraft={() => undefined}
        onPinChat={() => undefined}
        onArchiveChat={() => undefined}
        onDeleteChat={() => undefined}
        onRenameChat={() => undefined}
        onCheckForUpdates={() => undefined}
        onOpenExternal={() => undefined}
      />,
    ),
  );
  const row = host.querySelector(`[data-chat-id="${ROW.id}"] button`);

  if (row === null) throw new Error("The sidebar drew no row for the chat");

  return row;
}

const pointer = (row: Element, type: string): void =>
  void act(() => row.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0 })));

test("a row warms its chat once the pointer rests on it 150 ms, and not when it moves on sooner", () => {
  vi.useFakeTimers();
  const warmed: IdChat[] = [];
  const row = sidebar(warmed);

  pointer(row, "pointerover");
  act(() => {
    vi.advanceTimersByTime(100);
  });
  pointer(row, "pointerout");
  act(() => {
    vi.advanceTimersByTime(200);
  });
  expect(warmed).toEqual([]);

  pointer(row, "pointerover");
  act(() => {
    vi.advanceTimersByTime(150);
  });
  expect(warmed).toEqual([ROW.id]);
});

test("a row warms its chat at once when it is pressed", () => {
  vi.useFakeTimers();
  const warmed: IdChat[] = [];
  const row = sidebar(warmed);

  pointer(row, "pointerdown");
  expect(warmed).toEqual([ROW.id]);
});
