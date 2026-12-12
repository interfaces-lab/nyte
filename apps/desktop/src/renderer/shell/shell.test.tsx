import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ShellLayout } from "./layout.tsx";
import {
  activeWindowTab,
  buildTabItems,
  initialWindowTabs,
  reduceTabs,
  resolveTabShortcut,
} from "./tab-state.ts";

describe("tab state", () => {
  it("opens preview tabs, promotes on keep, closes and reopens", () => {
    let seq = 0;
    const nextId = () => `tab_${String(++seq)}`;
    let state = initialWindowTabs("tab_0");

    state = reduceTabs(
      state,
      { kind: "open", place: { kind: "chat", chatId: "c1" }, intent: "preview" },
      nextId,
    );
    expect(activeWindowTab(state)).toEqual({
      id: "tab_0",
      place: { kind: "chat", chatId: "c1" },
      preview: true,
    });

    state = reduceTabs(state, { kind: "keep-tab", tabId: "tab_0" }, nextId);
    expect(activeWindowTab(state).preview).toBe(false);

    state = reduceTabs(state, { kind: "new-tab" }, nextId);
    expect(state.tabs).toHaveLength(2);

    state = reduceTabs(state, { kind: "close-tab", tabId: "tab_0" }, nextId);
    expect(state.tabs).toHaveLength(1);

    state = reduceTabs(state, { kind: "reopen-tab" }, nextId);
    expect(state.tabs).toHaveLength(2);
    expect(activeWindowTab(state).place).toEqual({ kind: "chat", chatId: "c1" });
  });

  it("resolves digit and cycle tab shortcuts", () => {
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
  });
});

describe("ShellLayout", () => {
  it("renders titlebar, tab strip, sidebar, main content, and the bell", () => {
    const state = reduceTabs(
      initialWindowTabs("tab_0"),
      { kind: "open", place: { kind: "chat", chatId: "c1" }, intent: "preview" },
      () => "tab_1",
    );
    const tabs = buildTabItems(
      state,
      [
        {
          id: "c1",
          title: "Keep pinned chats visible",
          created_at: "2026-12-11T10:00:00Z",
          updated_at: "2026-12-11T14:00:00Z",
          sequence: "1",
          status: "completed",
        },
      ],
      new Set(["c1"]),
    );

    const html = renderToStaticMarkup(
      <ShellLayout
        sidebarOpen
        onToggleSidebar={() => undefined}
        sidebarWidth={256}
        onSidebarWidthChange={() => undefined}
        onCloseAbout={() => undefined}
        mac
        bell={<span>Needs You, 1 item</span>}
        tabStrip={{
          tabs,
          activeTabId: state.activeTabId,
          onActivate: () => undefined,
          onClose: () => undefined,
          onKeep: () => undefined,
          onNewTab: () => undefined,
          onPinChat: () => undefined,
          onRenameChat: () => undefined,
          onForkChat: () => undefined,
        }}
        sidebar={<div>Sidebar Content</div>}
      >
        <div>Main Content</div>
      </ShellLayout>,
    );

    expect(html).toContain("Keep pinned chats visible");
    expect(html).toContain("Sidebar Content");
    expect(html).toContain("Main Content");
    expect(html).toContain("Needs You, 1 item");
    expect(html).toContain("Hide sidebar");
  });

  it("renders collapsed sidebar state", () => {
    const state = initialWindowTabs("tab_0");
    const tabs = buildTabItems(state, []);

    const html = renderToStaticMarkup(
      <ShellLayout
        sidebarOpen={false}
        onToggleSidebar={() => undefined}
        sidebarWidth={256}
        onSidebarWidthChange={() => undefined}
        onCloseAbout={() => undefined}
        mac
        tabStrip={{
          tabs,
          activeTabId: state.activeTabId,
          onActivate: () => undefined,
          onClose: () => undefined,
          onKeep: () => undefined,
          onNewTab: () => undefined,
          onPinChat: () => undefined,
          onRenameChat: () => undefined,
          onForkChat: () => undefined,
        }}
        sidebar={<div>Hidden Sidebar</div>}
      >
        <div>Full Width Main</div>
      </ShellLayout>,
    );

    expect(html).toContain("Show sidebar");
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain("Full Width Main");
  });
});
