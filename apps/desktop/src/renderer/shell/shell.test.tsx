import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { applyDeskOps } from "../layout/desk.ts";
import type { Desk } from "../layout/desk.ts";
import { ShellLayout } from "./layout.tsx";
import { buildTabItems, EMPTY_PRESENTATION, resolveTabShortcut, windowTabs } from "./tab-state.ts";
import { reduceTabs } from "./tab-ops.ts";
import type { TabAction, TabsSource } from "./tab-state.ts";

function newChatDesk(): TabsSource {
  const desk: Desk = {
    id: "desk_main",
    label: "Main",
    revision: 1,
    tabs: [
      {
        id: "tab_0",
        preview: false,
        layout: {
          root: {
            kind: "pane",
            id: "pane_0",
            content: { kind: "draft", draft: "draft_0", started_at: 1 },
          },
        },
      },
    ],
    benches: [],
  };

  return { desk, local: { ...EMPTY_PRESENTATION, activeTabId: "tab_0" } };
}

function reduce(source: TabsSource, action: TabAction, createId: () => string): TabsSource {
  const change = reduceTabs(source, action, createId);
  const result = applyDeskOps(source.desk, change.ops);

  if (result.kind === "error") throw new Error(`The desk refused ${result.code}`);

  return { desk: result.desk, local: change.local };
}

describe("tab state", () => {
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
    const state = windowTabs(
      reduce(
        newChatDesk(),
        { kind: "open", place: { kind: "chat", chatId: "c1" }, intent: "preview" },
        () => "tab_1",
      ),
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
          onCloseOthers: () => undefined,
          onCloseRight: () => undefined,
          onMoveTab: () => undefined,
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
    const state = windowTabs(newChatDesk());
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
          onCloseOthers: () => undefined,
          onCloseRight: () => undefined,
          onMoveTab: () => undefined,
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
