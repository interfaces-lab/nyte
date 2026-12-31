import type { ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, test, vi } from "vitest";
import { buildSearchActions, filterSearchActions, filterSearchChats } from "./chat-search.tsx";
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

const FLAT = { ...DEFAULT_SESSION_VIEW, grouping: "none" } as const;

afterEach(() => preferences.sidebarView.set(DEFAULT_SESSION_VIEW));

describe("Sidebar", () => {
  test("renders primary nav rows, Projects header controls, and ProfileFooter", () => {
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

    expect(macHtml).toContain("Search");
    expect(macHtml).toContain('aria-label="Show by status"');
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

  test("the Settings row is the one way into Settings, and the footer names who it was given", () => {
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

    expect(html).toContain(">Settings<");
    expect(html.match(/aria-keyshortcuts="Meta\+,"/gu)).toHaveLength(1);
    expect(html).toContain("octocat");
    expect(html).not.toContain("Studio");
  });

  test("renders draft rows with hollow dot, default or custom title, and selected state", () => {
    preferences.sidebarView.set(FLAT);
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
      makeChat("c_working", {
        title: "Keep pinned chats visible",
        status: "running",
        pinned: true,
      }),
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
  });

  test("lists the newest chats and a Show More row for the rest, held or still on the server", () => {
    preferences.sidebarView.set(FLAT);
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

  test("says when archived chats couldn't be loaded, and offers to try again", () => {
    preferences.sidebarView.set({ ...FLAT, archived: true });
    const render = (failed: boolean): string =>
      renderToStaticMarkup(
        <TooltipProvider>
          <Sidebar
            chats={[]}
            archivedChats={{
              rows: [],
              more: false,
              loadMore: () => undefined,
              ...(failed ? { retry: () => undefined } : {}),
            }}
            mac
            {...SIDEBAR_HANDLERS}
          />
        </TooltipProvider>,
      );

    expect(render(true)).toMatch(/Couldn(?:'|&#x27;)t load archived chats.*Try Again/u);
    expect(render(false)).not.toContain("Try Again");
  });

  test("groups chats, one in a worktree among them, under their projects and Home, and offers older chats the server keeps", () => {
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <Sidebar
          chats={[
            makeChat("c_repo", {
              title: "Repo chat",
              folder: "/data/worktrees/c_repo/nyte/server",
              project: "/dev/nyte/server",
            }),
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

    expect(html).toContain("Projects");
    expect(html).toContain('aria-label="New Chat in nyte"');
    expect(html).toContain('aria-label="New Chat in Home"');
    expect(html.indexOf("Loose chat")).toBeLessThan(html.indexOf("Repo chat"));
    expect(html).toContain("Show More");
  });

  test("Home offers older chats while the server has more, though none of its own are loaded", () => {
    const html = (more: boolean): string =>
      renderToStaticMarkup(
        <TooltipProvider>
          <Sidebar
            chats={[makeChat("c_repo", { folder: "/dev/nyte" })]}
            workspaces={[
              {
                id: "ws_nyte",
                path: "/dev/nyte",
                name: "nyte",
                exists: true,
                git: true,
                trusted: true,
                chats: 1,
              },
            ]}
            more={more}
            mac
            {...SIDEBAR_HANDLERS}
          />
        </TooltipProvider>,
      );

    expect(html(false)).not.toContain('aria-label="New Chat in Home"');
    expect(html(true)).toContain('aria-label="New Chat in Home"');
    expect(html(true).split("Show More")).toHaveLength(2);
    expect(html(true)).not.toContain("No chats yet");
  });

  test("a project whose chats are all pinned says so", () => {
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <Sidebar
          chats={[makeChat("c_repo", { folder: "/dev/nyte", pinned: true })]}
          workspaces={[
            {
              id: "ws_nyte",
              path: "/dev/nyte",
              name: "nyte",
              exists: true,
              git: true,
              trusted: true,
              chats: 1,
            },
          ]}
          mac
          {...SIDEBAR_HANDLERS}
        />
      </TooltipProvider>,
    );

    expect(html).toContain("All chats are pinned");
    expect(html).not.toContain("No chats yet");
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

    expect(html).toContain('src="https://example.com/octocat.png"');
  });

  test("before the server has named its machine it is This Mac", () => {
    expect(footer({})).toContain("This Mac");
    expect(footer({ mac: false })).toContain("This Computer");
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
      "Settings",
      "Appearance",
      "Providers",
      "Server",
      "Usage",
      "Customize",
    ]);
    expect(filterSearchActions(actions, "all", "anthropic").map((action) => action.label)).toEqual([
      "Providers",
    ]);
    expect(actions[0]?.shortcut).toEqual(["⌘", "N"]);
    expect(actions[1]?.shortcut).toEqual(["⌘", "O"]);
  });

  test("Switch Design is an action only where there are designs, and a design's name finds it", () => {
    const actions = buildSearchActions({
      mac: true,
      onNewChat: vi.fn(),
      onOpenFolder: vi.fn(),
      designs: ["Matrix", "Tide"],
    });

    expect(filterSearchActions(actions, "actions", "").map((action) => action.label)).toEqual([
      "New Chat",
      "Open Folder…",
      "Switch Design…",
    ]);
    expect(filterSearchActions(actions, "all", "tide").map((action) => action.label)).toEqual([
      "Switch Design…",
    ]);
  });

  test("each Settings action opens the Settings window on a page it has", () => {
    const opened: (string | undefined)[] = [];
    const actions = buildSearchActions({
      mac: true,
      onNewChat: vi.fn(),
      onOpenFolder: vi.fn(),
      onOpenSettings: (page) => opened.push(page),
    });

    for (const action of filterSearchActions(actions, "settings", "")) {
      if (action.kind === "run") action.run();
    }

    expect(opened).toEqual([undefined, "appearance", "providers", "server", "usage"]);
    expect(filterSearchActions(actions, "all", "tailscale").map((action) => action.label)).toEqual([
      "Server",
    ]);
  });
});
