import type { ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import {
  buildSearchActions,
  ChatSearch,
  filterSearchActions,
  filterSearchChats,
} from "./chat-search.tsx";
import { ProfileFooter } from "./profile-footer.tsx";
import { filterSidebarChats, normalizeChatTitle, Sidebar } from "./sidebar.tsx";
import type { SidebarDraft } from "./sidebar.tsx";

const NOW = Date.UTC(2026, 4, 15, 14, 0, 0);

function makeChat(id: IdChat, overrides: Partial<ChatsRow> = {}): ChatsRow {
  const defaultTime = new Date(NOW - 3 * 60 * 60_000).toISOString();
  return {
    id,
    title: `Chat ${id}`,
    created_at: overrides.updated_at ?? defaultTime,
    updated_at: defaultTime,
    sequence: "1",
    ...overrides,
  };
}

describe("Sidebar", () => {
  test("renders primary nav rows, Chats header controls, and ProfileFooter", () => {
    const macHtml = renderToStaticMarkup(
      <TooltipProvider>
        <Sidebar
          chats={[makeChat("c_1", { title: "Port StyleX sidebar tokens" })]}
          mac
          customizeActive
          onNewChat={vi.fn()}
          onOpenSearch={vi.fn()}
          onOpenCustomize={vi.fn()}
          onOpenSettings={vi.fn()}
          onOpenFolder={vi.fn()}
          onSelectChat={vi.fn()}
        />
      </TooltipProvider>,
    );

    expect(macHtml).toContain("New Chat");
    expect(macHtml).toContain("Search");
    expect(macHtml).toContain("Customize");
    expect(macHtml).toContain("Settings");
    expect(macHtml).toContain("Chats");
    expect(macHtml).toContain('aria-label="Filter chats"');
    expect(macHtml).toContain('aria-label="Open folder"');
    expect(macHtml).toContain("Profile");
    expect(macHtml).toContain("⌘");
    expect(macHtml).toContain('aria-current="page"');

    const winHtml = renderToStaticMarkup(
      <TooltipProvider>
        <Sidebar
          chats={[]}
          mac={false}
          onNewChat={vi.fn()}
          onOpenSearch={vi.fn()}
          onSelectChat={vi.fn()}
        />
      </TooltipProvider>,
    );

    expect(winHtml).toContain("Ctrl");
    expect(winHtml).toContain("No chats yet");
    expect(winHtml).not.toContain('aria-label="Open folder"');
  });

  test("renders draft rows with hollow dot, default or custom title, and selected state", () => {
    const drafts: readonly SidebarDraft[] = [
      { id: "draft_1", updatedAt: NOW - 60_000 },
      { id: "draft_2", title: "Release checklist", updatedAt: NOW - 120_000 },
    ];

    const html = renderToStaticMarkup(
      <TooltipProvider>
        <Sidebar
          chats={[]}
          drafts={drafts}
          activeDraftId="draft_1"
          mac
          onNewChat={vi.fn()}
          onOpenSearch={vi.fn()}
          onSelectChat={vi.fn()}
          onSelectDraft={vi.fn()}
          onDeleteDraft={vi.fn()}
        />
      </TooltipProvider>,
    );

    expect(html).toContain('data-testid="draft-row"');
    expect(html).toContain('aria-label="Draft"');
    expect(html).toContain("Draft: New Chat");
    expect(html).toContain("Release checklist");
    expect(html).toContain('aria-label="Delete Draft: New Chat"');
  });

  test("renders chat states (working, waiting, failed, unread, done), ask subtitle, and hover actions", () => {
    const chats: readonly ChatsRow[] = [
      makeChat("c_working", { title: "Keep pinned chats visible", status: "running" }),
      makeChat("c_done", { title: "Port StyleX sidebar tokens", status: "completed" }),
      makeChat("c_waiting", { title: "Review release approval flow", waiting: 1 }),
      makeChat("c_failed", { title: "Fix WebSocket reconnect backoff", status: "failed" }),
      makeChat("c_unread", { title: "Verify sidebar keyboard navigation", unread: true }),
      makeChat("c_archived", { title: "Archived thread", archived: true }),
      makeChat("c_subagent", { title: "Subagent thread", parent: "c_working" }),
    ];

    const askByChatId = new Map<IdChat, string>([
      ["c_working", "Renderer scope"],
      ["c_waiting", "Linear API key"],
    ]);

    const html = renderToStaticMarkup(
      <TooltipProvider>
        <Sidebar
          chats={chats}
          selectedChatId="c_working"
          blockedChatIds={new Set<IdChat>(["c_working"])}
          askByChatId={askByChatId}
          pinnedChatIds={new Set<IdChat>(["c_working"])}
          mac
          onNewChat={vi.fn()}
          onOpenSearch={vi.fn()}
          onSelectChat={vi.fn()}
          onPinChat={vi.fn()}
          onArchiveChat={vi.fn()}
        />
      </TooltipProvider>,
    );

    expect(html).toContain("Keep pinned chats visible");
    expect(html).toContain("Renderer scope");
    expect(html).toContain("Linear API key");
    expect(html).toContain("Port StyleX sidebar tokens");
    expect(html).toContain('aria-label="Waiting for you"');
    expect(html).toContain('aria-label="Failed"');
    expect(html).toContain('aria-label="Unread"');
    expect(html).toContain('aria-label="Unpin Keep pinned chats visible"');
    expect(html).toContain('aria-label="Archive Keep pinned chats visible"');
    expect(html).not.toContain("Archived thread");
    expect(html).not.toContain("Subagent thread");

    const workingHtml = renderToStaticMarkup(
      <TooltipProvider>
        <Sidebar
          chats={[makeChat("c_work", { title: "Active build", status: "running" })]}
          mac
          onNewChat={vi.fn()}
          onOpenSearch={vi.fn()}
          onSelectChat={vi.fn()}
        />
      </TooltipProvider>,
    );

    expect(workingHtml).toContain('aria-label="Working"');
  });

  test("filters chats by archived, unread, working, excludes subagents, and orders pinned first", () => {
    const rows: readonly ChatsRow[] = [
      makeChat("c_done", { title: "Done" }),
      makeChat("c_unread", { title: "Unread", unread: true }),
      makeChat("c_work", { title: "Working", status: "running" }),
      makeChat("c_pinned", { title: "Pinned" }),
      makeChat("c_archived", { title: "Archived", archived: true }),
      makeChat("c_sub", { title: "Subagent", parent: "c_done" }),
    ];

    const defaultIds = filterSidebarChats(
      rows,
      { archived: false, unread: false, working: false },
      undefined,
      new Set<IdChat>(["c_pinned"]),
    ).map((chat) => chat.id);
    expect(defaultIds).toEqual(["c_pinned", "c_done", "c_unread", "c_work"]);

    const unreadIds = filterSidebarChats(rows, {
      archived: false,
      unread: true,
      working: false,
    }).map((chat) => chat.id);
    expect(unreadIds).toEqual(["c_unread"]);

    const workingIds = filterSidebarChats(rows, {
      archived: false,
      unread: false,
      working: true,
    }).map((chat) => chat.id);
    expect(workingIds).toEqual(["c_work"]);

    const archivedIds = filterSidebarChats(rows, {
      archived: true,
      unread: false,
      working: false,
    }).map((chat) => chat.id);
    expect(archivedIds).toEqual(["c_archived"]);

    expect(normalizeChatTitle("  Fix   sidebar\nlayout  ")).toBe("Fix sidebar layout");
    expect(normalizeChatTitle("   ")).toBe("");
  });
});

describe("ProfileFooter", () => {
  test("renders default Profile label and Settings toggle", () => {
    const defaultHtml = renderToStaticMarkup(<ProfileFooter mac settingsOpen={false} />);
    expect(defaultHtml).toContain("Profile");
    expect(defaultHtml).toContain('aria-label="Settings"');
    expect(defaultHtml).toContain('aria-keyshortcuts="Meta+,"');

    const signedInHtml = renderToStaticMarkup(
      <ProfileFooter
        account={{
          kind: "signed_in",
          login: "octocat",
          avatarUrl: "https://example.com/octocat.png",
        }}
        updateState={{ kind: "ready" }}
        settingsOpen
        mac={false}
      />,
    );
    expect(signedInHtml).toContain("octocat");
    expect(signedInHtml).toContain("https://example.com/octocat.png");
    expect(signedInHtml).toContain('aria-keyshortcuts="Control+,"');
    expect(signedInHtml).toContain('aria-pressed="true"');
  });
});

describe("ChatSearch", () => {
  test("filters chats by query, ranks prefix matches first, and excludes archived and subagents", () => {
    const chats: readonly ChatsRow[] = [
      makeChat("c_1", { title: "Fix Café layout", folder: "/dev/Nyte" }),
      makeChat("c_2", { title: "Sidebar search palette", folder: "/dev/nyte" }),
      makeChat("c_3", { title: "Fix sidebar layout", folder: "/dev/nyte" }),
      makeChat("c_4", { title: "Sidebar archived", archived: true }),
      makeChat("c_5", { title: "Sidebar subagent", parent: "c_2" }),
    ];

    expect(filterSearchChats(chats, "").map((chat) => chat.id)).toEqual(["c_1", "c_2", "c_3"]);
    expect(filterSearchChats(chats, "sidebar").map((chat) => chat.id)).toEqual(["c_2", "c_3"]);
    expect(filterSearchChats(chats, "  CAFE\u0301 nyte ").map((chat) => chat.id)).toEqual(["c_1"]);
  });

  test("builds and filters actions across All, Chats, Actions, and Settings tabs", () => {
    const actions = buildSearchActions({
      mac: true,
      onNewChat: vi.fn(),
      onOpenFolder: vi.fn(),
      onOpenSettings: vi.fn(),
      onOpenCustomize: vi.fn(),
    });

    expect(filterSearchActions(actions, "chats", "")).toEqual([]);
    expect(filterSearchActions(actions, "actions", "").map((action) => action.label)).toEqual([
      "New Chat",
      "Open Folder…",
    ]);
    expect(filterSearchActions(actions, "settings", "").map((action) => action.label)).toEqual([
      "General Settings",
      "Appearance",
      "Providers",
      "Profile",
      "Customize",
    ]);
    expect(filterSearchActions(actions, "all", "anthropic").map((action) => action.label)).toEqual([
      "Providers",
    ]);
    expect(actions[0]?.shortcut).toEqual(["⌘", "N"]);
    expect(actions[1]?.shortcut).toEqual(["⌘", "O"]);
  });

  test("renders ChatSearch cleanly in closed and open states", () => {
    const chats: readonly ChatsRow[] = [
      makeChat("c_1", { title: "Keep pinned chats visible" }),
      makeChat("c_2", { title: "Review release approval flow", waiting: 1 }),
    ];

    const closedHtml = renderToStaticMarkup(
      <ChatSearch
        open={false}
        onOpenChange={vi.fn()}
        chats={chats}
        mac
        onSelectChat={vi.fn()}
        onNewChat={vi.fn()}
        onOpenFolder={vi.fn()}
      />,
    );
    expect(closedHtml).toBe("");

    const openHtml = renderToStaticMarkup(
      <ChatSearch
        open
        onOpenChange={vi.fn()}
        chats={chats}
        blockedChatIds={new Set<IdChat>(["c_2"])}
        mac
        onSelectChat={vi.fn()}
        onNewChat={vi.fn()}
        onOpenFolder={vi.fn()}
        onOpenSettings={vi.fn()}
        onOpenCustomize={vi.fn()}
      />,
    );
    expect(typeof openHtml).toBe("string");
  });
});
