// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import { DEFAULT_SESSION_VIEW } from "@nyte-ai/sdk/view";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { preferences } from "./sidebar-view.ts";
import { Sidebar } from "./sidebar.tsx";
import type { SidebarProps } from "./sidebar.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const WORKSPACES: SidebarProps["workspaces"] = [
  {
    id: "ws_nyte",
    path: "/dev/nyte",
    name: "nyte",
    exists: true,
    git: true,
    trusted: true,
    chats: 9,
  },
  {
    id: "ws_inky",
    path: "/dev/inky",
    name: "inky",
    exists: true,
    git: true,
    trusted: true,
    chats: 1,
  },
];

const HANDLERS = {
  onNewChat: vi.fn(),
  onOpenSearch: vi.fn(),
  onOpenFolder: vi.fn(),
  onSelectChat: vi.fn(),
  onSelectDraft: vi.fn(),
  onDeleteDraft: vi.fn(),
  onPinChat: vi.fn(),
  onArchiveChat: vi.fn(),
  onSettleChat: vi.fn(),
  onDeleteChat: vi.fn(),
  onRenameChat: vi.fn(),
};

const DAY_MS = 24 * 60 * 60_000;

function makeChat(id: IdChat, overrides: Partial<ChatsRow> = {}): ChatsRow {
  const at = new Date(Date.now() - 60_000).toISOString();

  return {
    id,
    title: id,
    folder: "/dev/nyte",
    created_at: at,
    updated_at: at,
    sequence: "1",
    ...overrides,
  };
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
  preferences.sidebarView.set(DEFAULT_SESSION_VIEW);
  preferences.byStatus.set(false);
  preferences.settledOpen.set(false);
  vi.clearAllMocks();
});

function render(chats: readonly ChatsRow[], extra: Partial<SidebarProps> = {}): void {
  act(() =>
    root.render(
      <TooltipProvider>
        <Sidebar
          chats={chats}
          workspaces={WORKSPACES}
          settleAfter={7 * DAY_MS}
          mac
          {...HANDLERS}
          {...extra}
        />
      </TooltipProvider>,
    ),
  );
}

function button(label: string): HTMLButtonElement {
  const found = [...host.querySelectorAll("button")].find(
    (item) => item.getAttribute("aria-label") === label || item.textContent === label,
  );

  if (found === undefined) throw new Error(`no button "${label}"`);

  return found;
}

function listed(): Record<string, readonly (string | undefined)[]> {
  return Object.fromEntries(
    [...host.querySelectorAll("section")].flatMap((section) => {
      const rows = [...section.querySelectorAll<HTMLElement>("[data-chat-id]")];
      const label = section.getAttribute("aria-label") ?? "";

      return section.querySelector("section") === null && rows.length > 0
        ? [[label, rows.map((row) => row.dataset.chatId)]]
        : [];
    }),
  );
}

test("by status, every project's chats group by status, questions and failures first, with Settled at the end", () => {
  render(
    [
      makeChat("c_unread", { unread: true, folder: "/dev/inky" }),
      makeChat("c_asks", { status: "running" }),
      makeChat("c_works", { status: "running" }),
      makeChat("c_stopped", { status: "stopped" }),
      makeChat("c_failed", { status: "failed", error: "boom" }),
      makeChat("c_read"),
      makeChat("c_old", {
        status: "failed",
        created_at: new Date(Date.now() - 9 * DAY_MS).toISOString(),
        updated_at: new Date(Date.now() - 8 * DAY_MS).toISOString(),
      }),
    ],
    {
      blockedChatIds: new Set<IdChat>(["c_asks"]),
      askByChatId: new Map([["c_asks", "Which one?"]]),
    },
  );

  act(() => preferences.byStatus.set(true));

  expect(listed()).toEqual({
    "Needs You": ["c_asks", "c_unread"],
    Working: ["c_works"],
    Stopped: ["c_failed", "c_stopped"],
  });
  expect(host.textContent).toContain("nyte · Which one?");
  expect(host.textContent).toContain("inky · Done");

  act(() => button("Settled2").click());
  expect(listed().Settled).toEqual(["c_read", "c_old"]);

  act(() => preferences.byStatus.set(false));
  expect(host.querySelector('section[aria-label="Projects"]')).not.toBeNull();
  expect(host.querySelector('section[aria-label="Settled"]')).toBeNull();
});

test("a status heading and its gaps match a project heading, so switching views moves nothing", () => {
  render([makeChat("c_works", { status: "running" })]);
  const projectHeading = host.querySelector("[data-list-header]")?.className;
  const projectList = host.querySelector('section[aria-label="Projects"]')?.className;

  act(() => preferences.byStatus.set(true));
  const status = host.querySelector('section[aria-label="Working"]');

  expect(projectHeading).toBeDefined();
  expect(status?.firstElementChild?.className).toBe(projectHeading);
  expect(status?.parentElement?.className).toBe(projectList);
});

function menuItem(label: string): HTMLElement | undefined {
  return [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')].find(
    (item) => item.textContent === label,
  );
}

async function openRowMenu(chatId: IdChat): Promise<void> {
  await act(async () => {
    host
      .querySelector(`[data-chat-id="${chatId}"]`)
      ?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    await Promise.resolve();
  });
}

test("only a chat that is over and not settled offers Settle in its menu", async () => {
  preferences.byStatus.set(true);
  const chats = [
    makeChat("c_unread", { unread: true }),
    makeChat("c_asks", { status: "running" }),
    makeChat("c_works", { status: "running" }),
    makeChat("c_failed", { status: "failed" }),
  ];
  const offers: string[] = [];

  render(chats, { blockedChatIds: new Set<IdChat>(["c_asks"]) });
  for (const chat of chats) {
    await openRowMenu(chat.id);
    const settle = menuItem("Settle Chat");

    if (settle !== undefined) offers.push(chat.id);
    await act(async () => {
      document
        .querySelector('[role="menu"]')
        ?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await Promise.resolve();
    });
    expect(document.querySelector('[role="menu"]')).toBeNull();
  }

  await openRowMenu("c_failed");
  act(() => menuItem("Settle Chat")?.click());

  expect(offers).toEqual(["c_unread", "c_failed"]);
  expect(HANDLERS.onSettleChat).toHaveBeenCalledWith("c_failed");
});

test("the open chat stays in Needs You once it is read, and settles when another opens or by hand", () => {
  preferences.byStatus.set(true);
  preferences.settledOpen.set(true);
  const other = makeChat("c_other", { status: "running" });

  render([makeChat("c_open", { unread: true }), other], { selectedChatId: "c_open" });
  render([makeChat("c_open"), other], { selectedChatId: "c_open" });
  expect(listed()).toEqual({ "Needs You": ["c_open"], Working: ["c_other"] });

  render([makeChat("c_open"), other], { selectedChatId: "c_other" });
  expect(listed()).toEqual({ Working: ["c_other"], Settled: ["c_open"] });

  render([makeChat("c_open"), other], { selectedChatId: "c_open" });
  expect(listed().Settled, "opening a settled chat leaves it settled").toEqual(["c_open"]);

  render([makeChat("c_open", { status: "running" }), other], { selectedChatId: "c_open" });
  render([makeChat("c_open"), other], { selectedChatId: "c_open" });
  expect(listed()["Needs You"], "its new reply is being read").toEqual(["c_open"]);

  render([makeChat("c_open", { settled: true }), other], { selectedChatId: "c_open" });
  expect(listed()).toEqual({ Working: ["c_other"], Settled: ["c_open"] });
});
