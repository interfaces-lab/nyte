// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { DEFAULT_SESSION_VIEW } from "@nyte-ai/sdk/view";
import { Sidebar } from "./sidebar.tsx";
import type { SidebarProps } from "./sidebar.tsx";
import { preferences } from "./sidebar-view.ts";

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

const WORKSPACES: SidebarProps["workspaces"] = [
  {
    id: "ws_nyte",
    path: "/dev/nyte",
    name: "nyte",
    exists: true,
    git: true,
    trusted: true,
    chats: 2,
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

function makeChat(id: IdChat, title: string, folder: string): ChatsRow {
  const at = new Date(Date.now() - 60_000).toISOString();

  return { id, title, folder, created_at: at, updated_at: at, sequence: "1" };
}

const CHATS = [
  makeChat("c_sidebar", "Redesign the sidebar", "/dev/nyte"),
  makeChat("c_server", "Explain the server", "/dev/nyte"),
  makeChat("c_film", "Orbit film storyboard", "/dev/inky"),
  makeChat("c_home", "Tailscale exit node", "/tmp"),
];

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
  vi.clearAllMocks();
});

function render(extra: Partial<SidebarProps> = {}): void {
  act(() =>
    root.render(
      <TooltipProvider>
        <Sidebar chats={CHATS} workspaces={WORKSPACES} mac {...HANDLERS} {...extra} />
      </TooltipProvider>,
    ),
  );
}

function field(): HTMLInputElement {
  const found = host.querySelector<HTMLInputElement>('input[aria-label="Filter chats"]');

  if (found === null) throw new Error("no Filter field");

  return found;
}

function type(value: string): void {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field(), value);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const shown = (): readonly (string | undefined)[] =>
  [...host.querySelectorAll<HTMLElement>("[data-chat-id]")].map((row) => row.dataset.chatId);

const folders = (): readonly (string | null)[] =>
  [...host.querySelectorAll('[data-list-header=""]')].map((header) => header.textContent);

describe("Filter", () => {
  test("shows the field while the pointer is over it, it has focus or text, and shuts after hover, click and click out", () => {
    render();
    const area = (): HTMLElement | null => field().closest('[role="search"]');
    const open = (): boolean => area()?.hasAttribute("data-open") === true;
    const hover = (over: boolean): void =>
      act(() => {
        area()?.dispatchEvent(
          over
            ? new PointerEvent("pointerover", { bubbles: true })
            : new PointerEvent("pointerout", { bubbles: true, relatedTarget: document.body }),
        );
      });

    expect(open()).toBe(false);
    hover(true);
    expect(open()).toBe(true);

    act(() => field().focus());
    hover(false);
    expect(open()).toBe(true);
    act(() => field().blur());
    expect(open()).toBe(false);

    type("side");
    expect(open()).toBe(true);
    type("");
    expect(open()).toBe(false);
  });

  test("its button opens the view menu and leaves the field alone, and a view filter keeps neither open", async () => {
    render();
    const area = field().closest('[role="search"]');
    const button = area?.querySelector<HTMLElement>('[aria-label="Customize sidebar"]');

    await act(async () => {
      button?.click();
      await Promise.resolve();
    });
    expect(document.querySelector('[role="menu"]')).not.toBeNull();
    expect(document.activeElement).not.toBe(field());

    act(() => preferences.sidebarView.set({ ...DEFAULT_SESSION_VIEW, archived: true }));
    expect(button?.getAttribute("aria-pressed")).toBe("true");
    expect(area?.hasAttribute("data-open")).toBe(false);
  });

  test("narrows the rows by title as one types, and drops folders with no match", () => {
    render();
    expect(shown()).toHaveLength(4);
    expect(folders()).toEqual(["Home", "nyte", "inky"]);

    type("side");
    expect(shown()).toEqual(["c_sidebar"]);
    expect(folders()).toEqual(["nyte"]);

    type("the SERVER");
    expect(shown()).toEqual(["c_server"]);
  });

  test("says when nothing matches, and Escape or Clear Filter brings every row back", () => {
    render();
    type("nothing like this");
    expect(shown()).toEqual([]);
    expect(host.textContent).toContain("No chats match");

    act(() => {
      field().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(field().value).toBe("");
    expect(shown()).toHaveLength(4);

    type("film");
    act(() => host.querySelector<HTMLElement>('[aria-label="Clear Filter"]')?.click());
    expect(shown()).toHaveLength(4);
  });

  test("asks the server for no more pages while it narrows the loaded rows", () => {
    const onLoadMore = vi.fn();

    render({ more: true, onLoadMore });
    onLoadMore.mockClear();
    type("side");

    expect(shown()).toEqual(["c_sidebar"]);
    expect(onLoadMore).not.toHaveBeenCalled();
  });
});

async function openGrouping(): Promise<readonly HTMLElement[]> {
  await act(async () => {
    host.querySelector<HTMLElement>('[aria-label="Customize sidebar"]')?.click();
    await Promise.resolve();
  });
  const trigger = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
    (item) => item.textContent === "Grouping",
  );
  await act(async () => {
    trigger?.click();
    await Promise.resolve();
  });

  return [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')];
}

describe("Grouping", () => {
  afterEach(() => preferences.byStatus.set(false));

  test("offers Status beside the other groupings, and stays in the menu while it shows status", async () => {
    render();
    const choices = await openGrouping();

    expect(choices.map((choice) => choice.textContent)).toEqual([
      "None",
      "Project",
      "Status",
      "Updated",
    ]);

    act(() => choices[2]?.click());
    expect(preferences.byStatus.get()).toBe(true);

    const still = [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')];
    const checked = still.find((choice) => choice.getAttribute("aria-checked") === "true");

    expect(checked?.textContent).toBe("Status");

    act(() => still[3]?.click());
    expect(preferences.byStatus.get()).toBe(false);
    expect(preferences.sidebarView.get().grouping).toBe("updated");
  });
});

describe("Footer buttons", () => {
  afterEach(() => {
    delete window.nyteHosts;
  });

  const labels = (): readonly (string | null)[] =>
    [...(host.querySelector('[role="search"]')?.parentElement?.children ?? [])]
      .filter((child) => child.tagName === "BUTTON")
      .map((button) => button.getAttribute("aria-label"));

  test("New Chat in Folder asks for a folder, and a browser has no New Host", () => {
    render();

    expect(labels()).toEqual(["New chat in folder"]);
    act(() => host.querySelector<HTMLElement>('[aria-label="New chat in folder"]')?.click());
    expect(HANDLERS.onOpenFolder).toHaveBeenCalledOnce();
  });

  test("New Host follows it where hosts can pair", () => {
    Object.assign(window, { nyteHosts: {} });
    render();

    expect(labels()).toEqual(["New chat in folder", "Pair with a host"]);
  });
});
