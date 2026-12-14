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
import { normalizeChatTitle, Sidebar } from "./sidebar.tsx";
import { preferences } from "./sidebar-view.ts";
import { DEFAULT_SESSION_VIEW } from "@nyte-ai/sdk/view";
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

const SIDEBAR_HANDLERS = {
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
  onCheckForUpdates: vi.fn(),
  onOpenExternal: vi.fn(),
};

describe("Sidebar", () => {
  test("renders primary nav rows, Chats header controls, and ProfileFooter", () => {
    const macHtml = renderToStaticMarkup(
      <TooltipProvider>
        <Sidebar
          chats={[makeChat("c_1", { title: "Port StyleX sidebar tokens" })]}
          mac
          customizeActive
          onOpenCustomize={vi.fn()}
          onOpenSettings={vi.fn()}
          {...SIDEBAR_HANDLERS}
        />
      </TooltipProvider>,
    );

    expect(macHtml).toContain("New Chat");
    expect(macHtml).toContain("Search");
    expect(macHtml).toContain("Customize");
    expect(macHtml).toContain("Chats");
    expect(macHtml).toContain('aria-label="Customize sidebar"');
    expect(macHtml).toContain('aria-label="Open folder"');
    expect(macHtml).toContain("⌘");
    expect(macHtml).toContain('aria-current="page"');

    const winHtml = renderToStaticMarkup(
      <TooltipProvider>
        <Sidebar chats={[]} mac={false} {...SIDEBAR_HANDLERS} />
      </TooltipProvider>,
    );

    expect(winHtml).toContain("Ctrl");
  });

  test("the footer's gear is the one way into Settings, and the footer names who it was given", () => {
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <Sidebar
          chats={[]}
          mac
          account={{ kind: "signed_in", login: "octocat" }}
          machineName="Studio"
          {...SIDEBAR_HANDLERS}
        />
      </TooltipProvider>,
    );

    expect(html).toContain('aria-label="Settings"');
    expect(html).not.toContain(">Settings<");
    expect(html).toContain("octocat");
    expect(html).not.toContain("Studio");
  });

  test("renders draft rows with hollow dot, default or custom title, and selected state", () => {
    const drafts: readonly SidebarDraft[] = [
      { id: "draft_1", updatedAt: NOW - 60_000 },
      { id: "draft_2", title: "Release checklist", updatedAt: NOW - 120_000 },
    ];

    const html = renderToStaticMarkup(
      <TooltipProvider>
        <Sidebar chats={[]} drafts={drafts} activeDraftId="draft_1" mac {...SIDEBAR_HANDLERS} />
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
      makeChat("c_waiting", { title: "Review release approval flow" }),
      makeChat("c_failed", {
        title: "Fix WebSocket reconnect backoff",
        status: "failed",
        error: "429 Too Many Requests",
        failure: "rate_limit",
      }),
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
          blockedChatIds={new Set<IdChat>(["c_working", "c_waiting"])}
          askByChatId={askByChatId}
          pinnedChatIds={new Set<IdChat>(["c_working"])}
          mac
          {...SIDEBAR_HANDLERS}
        />
      </TooltipProvider>,
    );

    expect(html).toContain("Keep pinned chats visible");
    expect(html).toContain("Renderer scope");
    expect(html).toContain("Linear API key");
    expect(html).toContain("Port StyleX sidebar tokens");
    expect(html).toContain('aria-label="Waiting for you"');
    expect(html).toContain('aria-label="Failed"');
    expect(html).toContain("Rate limit reached. Try again shortly.");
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
          {...SIDEBAR_HANDLERS}
        />
      </TooltipProvider>,
    );

    expect(workingHtml).toContain('aria-label="Working"');
  });

  test("lists the newest chats and a Show More row for the rest, held or still on the server", () => {
    const chats = Array.from({ length: 20 }, (_, index) =>
      makeChat(`c_${String(index).padStart(2, "0")}`, {
        title: `Older chat ${String(index)}`,
        created_at: new Date(NOW - index * 60 * 60_000).toISOString(),
      }),
    );
    const render = (rows: readonly ChatsRow[], more: boolean): string =>
      renderToStaticMarkup(
        <TooltipProvider>
          <Sidebar chats={rows} more={more} mac {...SIDEBAR_HANDLERS} />
        </TooltipProvider>,
      );

    const held = render(chats, false);
    expect(held.match(/data-testid="chat-row"/g)).toHaveLength(5);
    expect(held).toContain("Show 8 More");

    const all = render(chats.slice(0, 6), false);
    expect(all.match(/data-testid="chat-row"/g)).toHaveLength(6);
    expect(all).not.toContain("More");

    expect(render(chats.slice(0, 5), true)).toContain("Show More");
  });

  test("groups chats under their workspace folders and Home, and offers older chats the server keeps", () => {
    preferences.sidebarView.set({ ...DEFAULT_SESSION_VIEW, grouping: "repository" });
    try {
      const html = renderToStaticMarkup(
        <TooltipProvider>
          <Sidebar
            chats={[
              makeChat("c_repo", { title: "Repo chat", folder: "/dev/nyte/server" }),
              makeChat("c_home", { title: "Loose chat", folder: "/tmp" }),
            ]}
            workspaces={[
              {
                id: "ws_nyte",
                path: "/dev/nyte",
                name: "nyte",
                exists: true,
                git: true,
                trusted: true,
                chats: 30,
              },
            ]}
            more
            mac
            {...SIDEBAR_HANDLERS}
          />
        </TooltipProvider>,
      );

      expect(html).toContain("Workspaces");
      expect(html).toContain('aria-label="New Chat in nyte"');
      expect(html).toContain('aria-label="New Chat in Home"');
      expect(html.indexOf("Loose chat")).toBeLessThan(html.indexOf("Repo chat"));
      expect(html).toContain("Show More");
    } finally {
      preferences.sidebarView.set(DEFAULT_SESSION_VIEW);
    }
  });

  test("normalizes a chat title typed into rename", () => {
    expect(normalizeChatTitle("  Fix   sidebar\nlayout  ")).toBe("Fix sidebar layout");
    expect(normalizeChatTitle("   ")).toBe("");
  });
});

describe("ProfileFooter", () => {
  const footer = (props: Partial<Parameters<typeof ProfileFooter>[0]>): string =>
    renderToStaticMarkup(
      <ProfileFooter mac onCheckForUpdates={vi.fn()} onOpenExternal={vi.fn()} {...props} />,
    );

  test("names the GitHub account when one is signed in, with its avatar", () => {
    const html = footer({
      machineName: "Studio",
      account: {
        kind: "signed_in",
        login: "octocat",
        avatarUrl: "https://example.com/octocat.png",
      },
    });

    expect(html).toContain("octocat");
    expect(html).toContain('src="https://example.com/octocat.png"');
    expect(html).not.toContain("Studio");
  });

  test("names the machine when GitHub is signed out, isn't installed, or hasn't said", () => {
    for (const account of [{ kind: "signed_out" }, { kind: "cli_missing" }, undefined] as const) {
      const html = footer({ machineName: "Studio", account });

      expect(html).toContain("Studio");
      expect(html).not.toContain("<img");
    }
  });

  test("never reads Profile: before the server has named its machine it is This Mac", () => {
    expect(footer({})).toContain("This Mac");
    expect(footer({ mac: false })).toContain("This Computer");
    expect(footer({})).not.toContain("Profile");
  });

  test("the gear is pressed while Settings is open and carries the platform's shortcut", () => {
    const html = footer({ mac: false, settingsOpen: true });

    expect(html).toContain('aria-label="Settings"');
    expect(html).toContain('aria-keyshortcuts="Control+,"');
    expect(html).toContain('aria-pressed="true"');
    expect(footer({})).toContain('aria-keyshortcuts="Meta+,"');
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
      makeChat("c_2", { title: "Review release approval flow" }),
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
