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
  it("renders the tab row above the card once there are two tabs, the sidebar, the content and the bell", () => {
    let ids = 0;
    const createId = (): string => `id_${String((ids += 1))}`;
    const state = windowTabs(
      reduce(
        reduce(
          newChatDesk(),
          { kind: "open", place: { kind: "chat", chatId: "c1" }, intent: "permanent" },
          createId,
        ),
        { kind: "new-tab" },
        createId,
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
        codeSwitch={<span>Open in Nyte Code</span>}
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

    expect(tabs).toHaveLength(2);
    expect(html).toContain("Keep pinned chats visible");
    expect(html).toContain("Sidebar Content");
    expect(html).toContain("Main Content");
    expect(html).toContain("Needs You, 1 item");
    expect(html).toContain("Hide sidebar");
    expect(html.indexOf('role="tablist"')).toBeLessThan(html.indexOf("<main"));
    const order = ["Hide sidebar", "Open in Nyte Code", "Needs You, 1 item", "Sidebar Content"].map(
      (part) => html.indexOf(part),
    );

    expect(order[0]).toBeGreaterThan(-1);
    expect(order).toEqual(order.toSorted((left, right) => left - right));
    expect(html).toContain("--_head-controls:3");
  });

  it("renders no tab row for one tab, and the collapsed sidebar state", () => {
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
    expect(html).not.toContain('role="tablist"');
    expect(html).not.toContain("<header");
    expect(html).toContain("--_head-controls:1");
  });
});
