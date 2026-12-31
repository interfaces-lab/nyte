// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { Sidebar } from "./sidebar.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const HANDLERS = {
  onNewChat: vi.fn(),
  onOpenSearch: vi.fn(),
  onOpenFolder: vi.fn(),
  onSelectChat: vi.fn(),
  onSelectDraft: vi.fn(),
  onDeleteDraft: vi.fn(),
  onPinChat: vi.fn(),
  onArchiveChat: vi.fn(),
  onDeleteChat: vi.fn(),
  onRenameChat: vi.fn(),
};

function makeChat(id: IdChat, overrides: Partial<ChatsRow> = {}): ChatsRow {
  const at = new Date(Date.now() - 60_000).toISOString();

  return { id, title: id, created_at: at, updated_at: at, sequence: "1", ...overrides };
}

let host: HTMLElement;
let root: Root;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.clearAllMocks();
});

function render(chats: readonly ChatsRow[]): void {
  act(() =>
    root.render(
      <TooltipProvider>
        <Sidebar chats={chats} mac {...HANDLERS} />
      </TooltipProvider>,
    ),
  );
}

function rowButtons(chatId: IdChat): readonly HTMLButtonElement[] {
  return [
    ...host.querySelectorAll<HTMLButtonElement>(
      `[data-chat-id="${chatId}"] [data-nyte-session-row-actions] button`,
    ),
  ];
}

describe("chat row actions", () => {
  test("pin and archive sit on the row, each saying what it will do", () => {
    render([makeChat("c_plain"), makeChat("c_pinned", { pinned: true })]);

    expect(rowButtons("c_plain").map((button) => button.getAttribute("aria-label"))).toEqual([
      "Pin Chat: c_plain",
      "Archive Chat: c_plain",
    ]);
    expect(rowButtons("c_pinned")[0]?.getAttribute("aria-label")).toBe("Unpin Chat: c_pinned");

    act(() => rowButtons("c_plain")[0]?.click());
    expect(HANDLERS.onPinChat).toHaveBeenCalledWith("c_plain", true);

    act(() => rowButtons("c_pinned")[0]?.click());
    expect(HANDLERS.onPinChat).toHaveBeenCalledWith("c_pinned", false);

    act(() => rowButtons("c_plain")[1]?.click());
    expect(HANDLERS.onArchiveChat).toHaveBeenCalledWith("c_plain", true, "c_pinned");
  });

  test("right-click holds the rest, without Pin or Archive", async () => {
    render([makeChat("c_plain")]);

    await act(async () => {
      host
        .querySelector('[data-chat-id="c_plain"]')
        ?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });
    const items = [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].map(
      (item) => item.textContent,
    );

    expect(items).toEqual(["Open to the Side", "Rename Chat…", "Copy", "Delete Chat…"]);
  });
});
