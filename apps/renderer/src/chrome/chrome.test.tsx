import type { ChatsRow } from "@nyte-ai/sdk/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import {
  AboutDialog,
  activeWindowTab,
  formatAboutVersionInfo,
  initialWindowTabs,
  nextHeld,
  reduceWindowTabs,
  RELEASED,
  resolveTabShortcut,
  ShellChrome,
  tabName,
  windowTabItems,
} from "./index.ts";

let seq = 0;
const nextId = (): string => `tab_${++seq}`;

function chat(overrides: Partial<ChatsRow> = {}): ChatsRow {
  return {
    id: "chat_1",
    title: "Refactor chrome",
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    sequence: "1",
    ...overrides,
  };
}

describe("tab-model", () => {
  test("manages preview, permanent, close, reopen, reorder, and cycle transitions", () => {
    let state = initialWindowTabs("tab_0");
    expect(activeWindowTab(state).place).toEqual({ kind: "blank" });

    state = reduceWindowTabs(
      state,
      { kind: "open", place: { kind: "chat", chatId: "chat_1" }, target: "preview" },
      nextId,
    );
    expect(state.tabs).toHaveLength(1);
    expect(state.tabs[0]?.preview).toBe(true);
    expect(state.tabs[0]?.place).toEqual({ kind: "chat", chatId: "chat_1" });

    state = reduceWindowTabs(
      state,
      { kind: "open", place: { kind: "chat", chatId: "chat_2" }, target: "preview" },
      nextId,
    );
    expect(state.tabs).toHaveLength(1);
    expect(state.tabs[0]?.place).toEqual({ kind: "chat", chatId: "chat_2" });

    const firstId = state.activeTabId;
    state = reduceWindowTabs(state, { kind: "keep-tab", tabId: firstId }, nextId);
    expect(state.tabs[0]?.preview).toBe(false);

    state = reduceWindowTabs(
      state,
      { kind: "open", place: { kind: "chat", chatId: "chat_3" }, target: "permanent" },
      nextId,
    );
    expect(state.tabs).toHaveLength(2);
    const secondId = state.activeTabId;

    state = reduceWindowTabs(state, { kind: "cycle-tab", step: 1 }, nextId);
    expect(state.activeTabId).toBe(firstId);

    state = reduceWindowTabs(
      state,
      { kind: "reorder", tabIds: [secondId, firstId], tabId: secondId },
      nextId,
    );
    expect(state.tabs.map((tab) => tab.id)).toEqual([secondId, firstId]);

    state = reduceWindowTabs(state, { kind: "close-tab", tabId: secondId }, nextId);
    expect(state.tabs).toHaveLength(1);
    expect(state.closed).toHaveLength(1);

    state = reduceWindowTabs(state, { kind: "reopen-tab" }, nextId);
    expect(state.tabs).toHaveLength(2);
    expect(state.activeTabId).toBe(secondId);
  });

  test("resolves tab shortcuts for macOS and non-macOS", () => {
    expect(
      resolveTabShortcut(
        {
          key: "2",
          code: "Digit2",
          metaKey: true,
          ctrlKey: false,
          altKey: false,
          shiftKey: false,
          defaultPrevented: false,
          isComposing: false,
        },
        true,
      ),
    ).toEqual({ kind: "activate-index", index: 1 });

    expect(
      resolveTabShortcut(
        {
          key: "Tab",
          code: "Tab",
          metaKey: false,
          ctrlKey: true,
          altKey: false,
          shiftKey: true,
          defaultPrevented: false,
          isComposing: false,
        },
        true,
      ),
    ).toEqual({ kind: "cycle-tab", step: -1 });
  });
});

describe("held-keys & tab-items", () => {
  test("tracks held modifier keys and digit presses", () => {
    const held = nextHeld(RELEASED, {
      type: "keydown",
      metaKey: true,
      ctrlKey: false,
      code: "Digit3",
    });
    expect(held).toEqual({ meta: true, ctrl: false, digit: "3" });
    expect(nextHeld(held, undefined)).toBe(RELEASED);
  });

  test("derives tab items and accessible tab names from chats", () => {
    let state = initialWindowTabs("t1");
    state = reduceWindowTabs(
      state,
      { kind: "open", place: { kind: "chat", chatId: "chat_1" }, target: "preview" },
      nextId,
    );

    const items = windowTabItems(state, [
      chat({ id: "chat_1", title: "Fix tabs", status: "running", unread: true }),
    ]);
    expect(items).toHaveLength(1);
    const first = items[0];
    expect(first?.title).toBe("Fix tabs");
    expect(first !== undefined ? tabName(first, first.mark) : "").toBe(
      "Fix tabs, working, unread, preview",
    );
  });
});

describe("chrome rendering", () => {
  test("renders ShellChrome with Titlebar, WindowTabStrip, NeedsYou, and main card", () => {
    let state = initialWindowTabs("t1");
    state = reduceWindowTabs(
      state,
      { kind: "open", place: { kind: "chat", chatId: "chat_1" }, target: "permanent" },
      nextId,
    );
    const items = windowTabItems(state, [chat({ id: "chat_1", title: "Desktop parity" })]);

    const html = renderToStaticMarkup(
      <ShellChrome
        sidebarOpen
        onToggleSidebar={vi.fn()}
        mac
        desktop
        needsYouExtraCount={3}
        tabStrip={{
          tabs: items,
          activeTabId: state.activeTabId,
          onActivate: vi.fn(),
          onClose: vi.fn(),
          onKeep: vi.fn(),
          onNewTab: vi.fn(),
          onReorder: vi.fn(),
          onCloseOthers: vi.fn(),
          onCloseToRight: vi.fn(),
        }}
        sidebar={<aside>Sidebar</aside>}
      >
        <div>Stage body</div>
      </ShellChrome>,
    );

    expect(html).toContain("data-nyte-shell");
    expect(html).toContain("Hide sidebar");
    expect(html).toContain("Desktop parity");
    expect(html).toContain("New chat tab");
    expect(html).toContain("Needs You, 3 items");
    expect(html).toContain("Sidebar");
    expect(html).toContain("Stage body");
  });

  test("formats AboutDialog version info and constructs dialog cleanly", () => {
    const info = {
      name: "Nyte",
      version: "2.0.0",
      os: "macOS 25.0.0",
      arch: "arm64",
      electron: "45.6.1",
      chrome: "136.0.0.0",
    };

    expect(formatAboutVersionInfo(info)).toBe(
      "Nyte 2.0.0\nmacOS 25.0.0 (arm64)\nElectron 45.6.1\nChromium 136.0.0.0",
    );
    expect(() => renderToStaticMarkup(<AboutDialog info={info} onClose={vi.fn()} />)).not.toThrow();
  });
});
