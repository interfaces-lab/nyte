import type { ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import type { WorkspaceRow } from "../feeds/types.ts";
import { AccountFooter, updateLabel } from "./account-footer.tsx";
import { ChatList } from "./chat-list.tsx";
import type { SidebarDraftItem } from "./context.ts";
import { resolveListFocusTarget } from "./navigation.ts";
import type { ListStop } from "./navigation.ts";
import { labelRank, matchesWords } from "./palette-match.ts";
import { DraftRow, normalizeChatTitle, SessionRowView } from "./rows.tsx";
import { filterPaletteChats, SearchPalette } from "./search-palette.tsx";
import {
  clearSessionFilters,
  DEFAULT_SESSION_VIEW,
  deriveShelf,
  folderEntries,
  folderView,
  groupChatsByWorkspace,
  hasSessionFilters,
  listChats,
  neighbourChats,
  sessionPage,
  sessionsForView,
} from "./session-view.ts";
import type { SessionViewSettings } from "./session-view.ts";
import { Sidebar, SidebarColumn } from "./sidebar.tsx";
import { clampSidebarWidth, SIDEBAR_WIDTH } from "./window-sidebar.ts";

const NOW = Date.UTC(2026, 4, 15, 14, 0, 0);

function chat(id: IdChat, overrides: Partial<ChatsRow> = {}): ChatsRow {
  return {
    id,
    title: `Chat ${id}`,
    created_at: overrides.updated_at ?? new Date(NOW - 5 * 60_000).toISOString(),
    updated_at: new Date(NOW - 5 * 60_000).toISOString(),
    sequence: "1",
    ...overrides,
  };
}

function workspace(id: string, path: string, overrides: Partial<WorkspaceRow> = {}): WorkspaceRow {
  return {
    id,
    path,
    name: path.split("/").at(-1) ?? id,
    exists: true,
    git: true,
    trusted: true,
    chats: 1,
    ...overrides,
  };
}

function makeStop({
  header = false,
  expanded = false,
  groupHeader,
}: {
  readonly header?: boolean;
  readonly expanded?: boolean;
  readonly groupHeader?: ListStop;
} = {}): ListStop {
  return {
    matches: (selector) => selector === "[data-list-header]" && header,
    getAttribute: (name) => (name === "aria-expanded" ? String(expanded) : null),
    closest: (selector) =>
      selector === "[data-list-group]" && groupHeader !== undefined
        ? {
            querySelector: (childSelector) =>
              childSelector === "[data-list-header]" ? groupHeader : null,
          }
        : null,
  };
}

describe("session-view", () => {
  test("sessionPage shows open chat past fold and skips lone leftover row", () => {
    expect(sessionPage(20, 5, 0, -1)).toEqual({ visible: 5, next: 8, revealed: 8 });
    expect(sessionPage(20, 5, 0, 2)).toEqual({ visible: 5, next: 8, revealed: 8 });

    const raised = sessionPage(20, 5, 0, 11);
    expect(raised).toEqual({ visible: 12, next: 8, revealed: 15 });
    expect(sessionPage(20, 5, raised.revealed, -1)).toEqual({
      visible: 20,
      next: 0,
      revealed: 23,
    });
    expect(sessionPage(6, 5, 0, -1)).toMatchObject({ visible: 6, next: 0 });
  });

  test("filters archived, subagents, status, and environments cleanly", () => {
    const rows: readonly ChatsRow[] = [
      chat("c_done", { title: "Finished", updated_at: new Date(NOW - 10_000).toISOString() }),
      chat("c_work", {
        title: "Running",
        status: "running",
        updated_at: new Date(NOW - 20_000).toISOString(),
      }),
      chat("c_wait", {
        title: "Waiting",
        waiting: 1,
        updated_at: new Date(NOW - 30_000).toISOString(),
      }),
      chat("c_unread", {
        title: "Unread",
        unread: true,
        updated_at: new Date(NOW - 40_000).toISOString(),
      }),
      chat("c_arch", {
        title: "Archived",
        archived: true,
        updated_at: new Date(NOW - 50_000).toISOString(),
      }),
      chat("c_sub", {
        title: "Subagent",
        parent: "c_done",
        updated_at: new Date(NOW - 5000).toISOString(),
      }),
    ];

    const defaultIds = sessionsForView(rows, DEFAULT_SESSION_VIEW, "local", NOW).flatMap((g) =>
      g.chats.map((c) => c.id),
    );
    expect(defaultIds).toEqual(["c_done", "c_work", "c_wait", "c_unread"]);

    const archivedView: SessionViewSettings = { ...DEFAULT_SESSION_VIEW, archived: true };
    expect(hasSessionFilters(archivedView)).toBe(true);
    expect(
      sessionsForView(rows, archivedView, "local", NOW).flatMap((g) => g.chats.map((c) => c.id)),
    ).toEqual(["c_arch"]);

    const attentionView: SessionViewSettings = {
      ...DEFAULT_SESSION_VIEW,
      statuses: ["needs-attention"],
    };
    expect(
      sessionsForView(rows, attentionView, "local", NOW).flatMap((g) => g.chats.map((c) => c.id)),
    ).toEqual(["c_wait"]);

    const cloudOnlyView: SessionViewSettings = {
      ...DEFAULT_SESSION_VIEW,
      environments: ["cloud"],
    };
    expect(sessionsForView(rows, cloudOnlyView, "local", NOW)).toEqual([]);

    const cleared = clearSessionFilters({
      ...DEFAULT_SESSION_VIEW,
      archived: true,
      statuses: ["working"],
      environments: ["cloud"],
    });
    expect(hasSessionFilters(cleared)).toBe(false);
    expect(cleared).toEqual(DEFAULT_SESSION_VIEW);
  });

  test("sorts by created, updated, and status with pinned chats first", () => {
    const rows: readonly ChatsRow[] = [
      chat("c_a", { updated_at: new Date(NOW - 60_000).toISOString() }),
      chat("c_b", { status: "running", updated_at: new Date(NOW - 120_000).toISOString() }),
      chat("c_c", { waiting: 1, updated_at: new Date(NOW - 180_000).toISOString() }),
      chat("c_pinned", { updated_at: new Date(NOW - 240_000).toISOString() }),
    ];

    const ctx = {
      pinnedChatIds: new Set<IdChat>(["c_pinned"]),
      createdAtByChatId: new Map<IdChat, number>([
        ["c_a", NOW - 300_000],
        ["c_b", NOW - 10_000],
        ["c_c", NOW - 200_000],
        ["c_pinned", NOW - 400_000],
      ]),
    };

    const byCreated = sessionsForView(
      rows,
      { ...DEFAULT_SESSION_VIEW, sort: "created" },
      "local",
      NOW,
      ctx,
    )[0]?.chats.map((c) => c.id);
    expect(byCreated).toEqual(["c_pinned", "c_b", "c_c", "c_a"]);

    const byUpdated = sessionsForView(
      rows,
      { ...DEFAULT_SESSION_VIEW, sort: "updated" },
      "local",
      NOW,
      ctx,
    )[0]?.chats.map((c) => c.id);
    expect(byUpdated).toEqual(["c_pinned", "c_a", "c_b", "c_c"]);

    const byStatus = sessionsForView(
      rows,
      { ...DEFAULT_SESSION_VIEW, sort: "status" },
      "local",
      NOW,
      ctx,
    )[0]?.chats.map((c) => c.id);
    expect(byStatus).toEqual(["c_pinned", "c_c", "c_b", "c_a"]);
  });

  test("derives inbox shelves and respects shelf hold", () => {
    const pinnedChat = chat("c_pin");
    const unreadChat = chat("c_unread", { unread: true });
    const workingChat = chat("c_work", { status: "running" });
    const doneChat = chat("c_done");
    const archivedChat = chat("c_arch", { archived: true });
    const ctx = { pinnedChatIds: new Set<IdChat>(["c_pin"]) };

    expect(deriveShelf(pinnedChat, ctx, undefined)).toBe("inbox");
    expect(deriveShelf(unreadChat, ctx, undefined)).toBe("inbox");
    expect(deriveShelf(workingChat, ctx, undefined)).toBe("working");
    expect(deriveShelf(doneChat, ctx, undefined)).toBe("done");
    expect(deriveShelf(archivedChat, ctx, undefined)).toBe("archived");
    expect(deriveShelf(doneChat, ctx, { chatId: "c_done", shelf: "inbox" })).toBe("inbox");
  });

  test("groups chats by workspace and computes folder entries and neighbours", () => {
    const wsA = workspace("ws_a", "/Users/dev/alpha");
    const wsB = workspace("ws_b", "/Users/dev/beta");
    const rows: readonly ChatsRow[] = [
      chat("c_home", { updated_at: new Date(NOW - 10_000).toISOString() }),
      chat("c_a1", {
        folder: "/Users/dev/alpha/",
        updated_at: new Date(NOW - 20_000).toISOString(),
      }),
      chat("c_b1", {
        folder: "/Users/dev/beta",
        updated_at: new Date(NOW - 30_000).toISOString(),
      }),
    ];

    const groups = groupChatsByWorkspace(rows, [wsB, wsA]);
    const entries = folderEntries({
      workspaces: [wsB, wsA],
      groups,
      homeVisible: true,
      view: { ...DEFAULT_SESSION_VIEW, grouping: "repository" },
      now: NOW,
    });

    expect(entries.map((entry) => (entry.kind === "home" ? "home" : entry.name))).toEqual([
      "home",
      "alpha",
      "beta",
    ]);

    const listed = listChats({ groups, view: DEFAULT_SESSION_VIEW, now: NOW });
    expect(listed.map((item) => item.chat.id)).toEqual(["c_home", "c_a1", "c_b1"]);
    expect(
      neighbourChats(
        listed.map((item) => item.chat),
        "c_a1",
      ),
    ).toEqual(["c_home", "c_b1"]);

    const dated = folderView(
      [
        chat("c_today", { updated_at: new Date(NOW - 60_000).toISOString() }),
        chat("c_old", { updated_at: new Date(NOW - 40 * 24 * 60 * 60 * 1000).toISOString() }),
      ],
      { ...DEFAULT_SESSION_VIEW, grouping: "updated" },
      NOW,
    );
    expect(dated.map((g) => g.label)).toEqual(["Today", "Older"]);
  });
});

describe("ChatList rendering", () => {
  test("renders primary actions, flat chat rows, and omits Projects", () => {
    const html = renderToStaticMarkup(
      <ChatList
        chats={[
          chat("c_1", { title: "Refactor sidebar", unread: true }),
          chat("c_2", { title: "Fix build", status: "running" }),
          chat("c_3", { title: "Blocked task", waiting: 1 }),
        ]}
        selectedChatId="c_1"
        view={{ ...DEFAULT_SESSION_VIEW, grouping: "none" }}
        mac
        onSelectChat={vi.fn()}
        onNewChat={vi.fn()}
      />,
    );

    expect(html).toContain("New Chat");
    expect(html).toContain("Search");
    expect(html).toContain("Customize");
    expect(html).toContain("Settings");
    expect(html).toContain("Chats");
    expect(html).toContain("Refactor sidebar");
    expect(html).toContain("Fix build");
    expect(html).toContain("Blocked task");
    expect(html).toContain('aria-label="Unread"');
    expect(html).toContain('aria-label="Working"');
    expect(html).toContain('aria-label="Waiting for you"');
    expect(html).not.toContain("Projects");
    expect(html).not.toContain("New Project");
  });

  test("renders workspace folder grouping and pinned section", () => {
    const wsAlpha = workspace("ws_alpha", "/Users/dev/alpha");
    const wsBeta = workspace("ws_beta", "/Users/dev/beta", { exists: false });

    const html = renderToStaticMarkup(
      <ChatList
        chats={[
          chat("c_pin", { title: "Pinned thread", folder: "/Users/dev/alpha" }),
          chat("c_alpha", { title: "Alpha task", folder: "/Users/dev/alpha" }),
          chat("c_beta", { title: "Beta task", folder: "/Users/dev/beta" }),
        ]}
        workspaces={[wsAlpha, wsBeta]}
        pinnedChatIds={new Set<IdChat>(["c_pin"])}
        view={{ ...DEFAULT_SESSION_VIEW, grouping: "repository" }}
        onSelectChat={vi.fn()}
        onNewChat={vi.fn()}
      />,
    );

    expect(html).toContain("Pinned");
    expect(html).toContain("Pinned thread");
    expect(html).toContain("Workspaces");
    expect(html).toContain("alpha");
    expect(html).toContain("beta");
    expect(html).toContain("Alpha task");
    expect(html).toContain("Beta task");
  });

  test("renders inbox shelves and archived filter empty state", () => {
    const inboxHtml = renderToStaticMarkup(
      <ChatList
        chats={[
          chat("c_unread", { title: "New reply", unread: true }),
          chat("c_run", { title: "Running job", status: "running" }),
          chat("c_done", { title: "Older chat" }),
        ]}
        view={{ ...DEFAULT_SESSION_VIEW, grouping: "inbox" }}
        onSelectChat={vi.fn()}
        onNewChat={vi.fn()}
      />,
    );

    expect(inboxHtml).toContain("New reply");
    expect(inboxHtml).toContain("Working");
    expect(inboxHtml).toContain("Done");

    const filteredEmptyHtml = renderToStaticMarkup(
      <ChatList
        chats={[chat("c_active", { title: "Open chat" })]}
        view={{ ...DEFAULT_SESSION_VIEW, archived: true }}
        onSelectChat={vi.fn()}
        onNewChat={vi.fn()}
      />,
    );

    expect(filteredEmptyHtml).toContain("No chats match these filters");
    expect(filteredEmptyHtml).toContain("Clear Filters");
  });
});

describe("DraftRow and inline rename", () => {
  test("renders idle and starting draft rows", () => {
    const idleDraft: SidebarDraftItem = {
      id: "draft_1",
      text: "Draft message body",
      updatedAt: NOW - 60_000,
    };
    const startingDraft: SidebarDraftItem = {
      id: "draft_2",
      text: "Starting prompt",
      updatedAt: NOW - 10_000,
      starting: true,
    };

    const idleHtml = renderToStaticMarkup(<DraftRow draft={idleDraft} selected />);
    expect(idleHtml).toContain('aria-label="Draft"');
    expect(idleHtml).toContain("New Chat");
    expect(idleHtml).toContain("Draft: Draft message body");

    const startingHtml = renderToStaticMarkup(<DraftRow draft={startingDraft} selected={false} />);
    expect(startingHtml).toContain('aria-label="Working"');
    expect(startingHtml).toContain("Starting prompt");
  });

  test("renders inline rename input and normalizes renamed titles", () => {
    expect(normalizeChatTitle("  Fix   sidebar\nlayout  ")).toBe("Fix sidebar layout");
    expect(normalizeChatTitle("   ")).toBe("");

    const html = renderToStaticMarkup(
      <SessionRowView
        chat={chat("c_rename", { title: "Old Title" })}
        selected={false}
        draggable={false}
        unreachable={false}
        showUpdated
        pinned={false}
        mark="done"
        unread={false}
        ask={undefined}
        initialRename
      />,
    );

    expect(html).toContain('data-testid="chat-row-rename"');
    expect(html).toContain('aria-label="Rename Old Title"');
    expect(html).toContain('value="Old Title"');
  });
});

describe("SearchPalette and matching", () => {
  test("ranks prefix matches ahead of substring matches and matches multi-word queries", () => {
    expect(labelRank("New Chat", " new")).toBe(0);
    expect(labelRank("Toggle Terminal", "term")).toBe(1);
    expect(labelRank("Providers", "anthropic")).toBe(2);

    const appearance = ["Appearance", "theme color interface", "settings"];
    expect(matchesWords(appearance, "settings appear")).toBe(true);
    expect(matchesWords(appearance, "THEME")).toBe(true);
    expect(matchesWords(appearance, "")).toBe(true);
    expect(matchesWords(appearance, "dark theme")).toBe(false);
  });

  test("keeps Unicode, folder and multi-word matches when remote titles arrive", () => {
    const local = chat("local", { title: "Fix Café layout", folder: "/dev/Nyte" });
    const older = chat("older", { title: "Café nyte" });
    const query = "  CAFE\u0301 nyte ";
    expect(filterPaletteChats([local], query, [])).toEqual([local]);
    expect(
      filterPaletteChats([local], query, [older, { ...local, title: "Stale" }, older]),
    ).toEqual([older, local]);
    expect(filterPaletteChats([local], "layout fix", [older])).toContain(local);
  });

  test("filters palette chats excluding archived and subagent rows", () => {
    const rows: readonly ChatsRow[] = [
      chat("c_1", { title: "Fix sidebar layout", folder: "/dev/nyte" }),
      chat("c_2", { title: "Sidebar search palette", folder: "/dev/nyte" }),
      chat("c_3", { title: "Sidebar archived", archived: true }),
      chat("c_4", { title: "Sidebar subagent", parent: "c_1" }),
    ];

    expect(filterPaletteChats(rows, "sidebar").map((c) => c.id)).toEqual(["c_2", "c_1"]);
    expect(filterPaletteChats(rows, "nyte layout").map((c) => c.id)).toEqual(["c_1"]);

    const html = renderToStaticMarkup(
      <SearchPalette
        open={false}
        recentChats={rows}
        onOpenChange={vi.fn()}
        onOpenChat={vi.fn()}
        home={false}
        trigger={<button type="button">Search</button>}
      />,
    );
    expect(html).toContain("Search");
  });
});

describe("Roving focus navigation", () => {
  test("moves across stops with ArrowDown, ArrowUp, Home, End, ArrowRight, and ArrowLeft", () => {
    const headerCollapsed = makeStop({ header: true, expanded: false });
    const headerExpanded = makeStop({ header: true, expanded: true });
    const row1 = makeStop({ groupHeader: headerExpanded });
    const row2 = makeStop({ groupHeader: headerExpanded });
    const stops = [headerCollapsed, headerExpanded, row1, row2];

    expect(resolveListFocusTarget("ArrowDown", headerCollapsed, stops, 0)).toBe(headerExpanded);
    expect(resolveListFocusTarget("ArrowUp", row1, stops, 2)).toBe(headerExpanded);
    expect(resolveListFocusTarget("Home", row2, stops, 3)).toBe(headerCollapsed);
    expect(resolveListFocusTarget("End", headerCollapsed, stops, 0)).toBe(row2);

    expect(resolveListFocusTarget("ArrowRight", headerCollapsed, stops, 0)).toBe("toggle");
    expect(resolveListFocusTarget("ArrowRight", headerExpanded, stops, 1)).toBe(row1);
    expect(resolveListFocusTarget("ArrowRight", row1, stops, 2)).toBeUndefined();

    expect(resolveListFocusTarget("ArrowLeft", headerExpanded, stops, 1)).toBe("toggle");
    expect(resolveListFocusTarget("ArrowLeft", headerCollapsed, stops, 0)).toBeUndefined();
    expect(resolveListFocusTarget("ArrowLeft", row2, stops, 3)).toBe(headerExpanded);
  });
});

describe("Sidebar shell and AccountFooter", () => {
  test("clamps width and renders Sidebar, SidebarColumn, and AccountFooter", () => {
    expect(clampSidebarWidth(100)).toBe(SIDEBAR_WIDTH.min);
    expect(clampSidebarWidth(600)).toBe(SIDEBAR_WIDTH.max);
    expect(clampSidebarWidth(280.4)).toBe(280);

    expect(updateLabel({ kind: "idle" })).toBe("Check for Updates…");
    expect(updateLabel({ kind: "ready" })).toBe("Restart to Update…");
    expect(updateLabel({ kind: "failed" })).toBe("Update Available…");

    const expandedHtml = renderToStaticMarkup(
      <Sidebar open width={280} desktop>
        <SidebarColumn>
          <AccountFooter
            account={{ kind: "ready", account: { login: "octocat" } }}
            updateState={{ kind: "ready" }}
            settingsOpen={false}
            mac
          />
        </SidebarColumn>
      </Sidebar>,
    );

    expect(expandedHtml).toContain('data-state="expanded"');
    expect(expandedHtml).toContain('role="separator"');
    expect(expandedHtml).toContain('aria-valuenow="280"');
    expect(expandedHtml).toContain("octocat");
    expect(expandedHtml).toContain('aria-label="Settings"');

    const collapsedHtml = renderToStaticMarkup(
      <Sidebar open={false} width={256}>
        <SidebarColumn>
          <AccountFooter machineName="MacBook" />
        </SidebarColumn>
      </Sidebar>,
    );

    expect(collapsedHtml).toContain('data-state="collapsed"');
    expect(collapsedHtml).not.toContain('role="separator"');
    expect(collapsedHtml).toContain("MacBook");
  });
});
