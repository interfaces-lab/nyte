import type { ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import type { IconName } from "@nyte-ai/ui/icon";
import { chatDisplayTitle, taskStateForChat } from "@nyte-ai/sdk/view";
import type { TaskState } from "@nyte-ai/sdk/view";

export type TabPlace =
  | { readonly kind: "blank"; readonly startedAt: number }
  | { readonly kind: "chat"; readonly chatId: IdChat }
  | CustomizePlace;

/** The Customize page: the tab it shows, and the folder whose skills it lists beside the home's. */
export interface CustomizePlace {
  readonly kind: "customize";
  readonly section: string | undefined;
  readonly folder: string | undefined;
}

export interface WindowTab {
  readonly id: string;
  readonly place: TabPlace;
  readonly preview: boolean;
}

export interface WindowTabsState {
  readonly tabs: readonly WindowTab[];
  readonly activeTabId: string;
  readonly recent: readonly string[];
  readonly closed: readonly { readonly tab: WindowTab; readonly index: number }[];
}

export type OpenTabIntent = "preview" | "permanent" | "background" | "here" | "next-to-parent";

export type TabAction =
  | { readonly kind: "open"; readonly place: TabPlace; readonly intent: OpenTabIntent }
  | { readonly kind: "new-tab" }
  | { readonly kind: "keep-tab"; readonly tabId: string }
  | { readonly kind: "close-tab"; readonly tabId: string }
  | { readonly kind: "reopen-tab" }
  | { readonly kind: "activate-tab"; readonly tabId: string }
  | { readonly kind: "activate-index"; readonly index: number }
  | { readonly kind: "cycle-tab"; readonly step: 1 | -1 }
  | { readonly kind: "close-chats"; readonly chatIds: ReadonlySet<IdChat> };

export interface TabItemView {
  readonly id: string;
  readonly title: string;
  readonly chatId: IdChat | undefined;
  readonly icon: IconName;
  readonly preview: boolean;
  readonly mark?: { readonly state: TaskState; readonly unread: boolean };
  /** The chat's own state, when the tab shows a chat the list has. */
  readonly chat?: {
    readonly pinned: boolean;
    readonly folder: string | undefined;
    readonly subagent: boolean;
  };
}

/** What a tab's context menu offers, each only when it can do something for this tab. */
export interface TabMenu {
  readonly keepOpen: boolean;
  readonly chat?: {
    readonly id: IdChat;
    readonly pinned: boolean;
    /** A subagent's chat can't be pinned: the sidebar doesn't list it, so a pin would show nowhere. */
    readonly pinnable: boolean;
    /** A chat whose run is going can't be forked: the copy would end inside that run. */
    readonly forkable: boolean;
    readonly folder: string | undefined;
  };
  /** Closing a tab only works while another is left to show. */
  readonly closable: boolean;
}

const RUNNING: ReadonlySet<TaskState> = new Set(["working", "retrying", "waiting"]);

export function tabMenu(tab: TabItemView, count: number): TabMenu {
  return {
    keepOpen: tab.preview,
    ...(tab.chatId === undefined || tab.chat === undefined
      ? {}
      : {
          chat: {
            id: tab.chatId,
            pinned: tab.chat.pinned,
            pinnable: !tab.chat.subagent,
            forkable: tab.mark === undefined || !RUNNING.has(tab.mark.state),
            folder: tab.chat.folder,
          },
        }),
    closable: count > 1,
  };
}

function blankPlace(): TabPlace {
  return { kind: "blank", startedAt: Date.now() };
}
const PLACE_ICONS = {
  blank: "new-chat",
  chat: "new-chat",
  customize: "customize",
} satisfies Record<TabPlace["kind"], IconName>;

const CLOSED_LIMIT = 25;
const RECENT_LIMIT = 50;

export function initialWindowTabs(id: string, initialChatId?: IdChat): WindowTabsState {
  const place: TabPlace =
    initialChatId === undefined ? blankPlace() : { kind: "chat", chatId: initialChatId };
  return {
    tabs: [{ id, place, preview: false }],
    activeTabId: id,
    recent: [],
    closed: [],
  };
}

export function activeWindowTab(state: WindowTabsState): WindowTab {
  const tab = state.tabs.find((candidate) => candidate.id === state.activeTabId) ?? state.tabs[0];
  if (tab === undefined) throw new Error("A window always holds at least one tab.");
  return tab;
}

function samePlace(left: TabPlace, right: TabPlace): boolean {
  if (left.kind === "customize" && right.kind === "customize") return true;
  return left.kind === "chat" && right.kind === "chat" && left.chatId === right.chatId;
}

function reveal(tab: WindowTab, place: TabPlace): WindowTab {
  if (tab.place.kind !== "customize" || place.kind !== "customize") return tab;
  return {
    ...tab,
    place: {
      ...place,
      section: place.section ?? tab.place.section,
      folder: place.folder ?? tab.place.folder,
    },
  };
}

function activate(state: WindowTabsState, tabId: string): WindowTabsState {
  if (state.activeTabId === tabId) return state;
  return {
    ...state,
    activeTabId: tabId,
    recent: [
      state.activeTabId,
      ...state.recent.filter((id) => id !== tabId && id !== state.activeTabId),
    ].slice(0, RECENT_LIMIT),
  };
}

function replaceTab(state: WindowTabsState, next: WindowTab): WindowTabsState {
  return {
    ...state,
    tabs: state.tabs.map((tab) => (tab.id === next.id ? next : tab)),
  };
}

function removeTabs(
  state: WindowTabsState,
  tabIds: ReadonlySet<string>,
  closed: WindowTabsState["closed"],
  createId: () => string,
): WindowTabsState {
  if (!state.tabs.some((tab) => tabIds.has(tab.id))) return state;

  const remaining: WindowTabsState = {
    ...state,
    tabs: state.tabs.filter((tab) => !tabIds.has(tab.id)),
    recent: state.recent.filter((id) => !tabIds.has(id)),
    closed,
  };

  if (!tabIds.has(state.activeTabId)) return remaining;

  const index = state.tabs.findIndex((tab) => tab.id === state.activeTabId);
  const nextId =
    remaining.recent[0] ??
    state.tabs.slice(index + 1).find((tab) => !tabIds.has(tab.id))?.id ??
    state.tabs.slice(0, index).findLast((tab) => !tabIds.has(tab.id))?.id;

  if (nextId !== undefined) {
    return {
      ...remaining,
      activeTabId: nextId,
      recent: remaining.recent.filter((id) => id !== nextId),
    };
  }

  const fresh: WindowTab = { id: createId(), place: blankPlace(), preview: false };
  return { ...remaining, tabs: [fresh], activeTabId: fresh.id };
}

/** A New Chat tab holding a typed draft: it stays a tab of its own, and Reopen brings it back. */
export type DraftedTab = (tabId: string) => boolean;

const NONE_DRAFTED: DraftedTab = () => false;

function closeTabs(
  state: WindowTabsState,
  tabIds: ReadonlySet<string>,
  createId: () => string,
  drafted: DraftedTab,
): WindowTabsState {
  const leaving = state.tabs.flatMap((tab, index) =>
    tabIds.has(tab.id) && (tab.place.kind !== "blank" || drafted(tab.id))
      ? [{ tab: { ...tab, preview: false }, index }]
      : [],
  );
  return removeTabs(
    state,
    tabIds,
    [...leaving.toReversed(), ...state.closed].slice(0, CLOSED_LIMIT),
    createId,
  );
}

function openPlace(
  state: WindowTabsState,
  place: TabPlace,
  intent: OpenTabIntent,
  createId: () => string,
  drafted: DraftedTab,
): WindowTabsState {
  const reusable = (tab: WindowTab): boolean => tab.place.kind === "blank" && !drafted(tab.id);
  const existing = state.tabs.find((tab) => samePlace(tab.place, place));
  if (existing !== undefined) {
    if (intent === "background") return state;
    const shown = reveal(existing, place);
    const promoted =
      shown !== existing || (intent === "permanent" && existing.preview)
        ? replaceTab(state, {
            ...shown,
            preview: intent === "permanent" ? false : existing.preview,
          })
        : state;
    return activate(promoted, existing.id);
  }

  const active = activeWindowTab(state);
  const afterActive = state.tabs.findIndex((tab) => tab.id === state.activeTabId) + 1;

  if (intent === "here") {
    return replaceTab(state, { ...active, place, preview: false });
  }

  if (intent === "next-to-parent") {
    const kept = replaceTab(state, { ...active, preview: false });
    const stale = kept.tabs.find((tab) => tab.preview);

    return openPlace(
      stale === undefined ? kept : removeTabs(kept, new Set([stale.id]), kept.closed, createId),
      place,
      "preview",
      createId,
      drafted,
    );
  }

  if (place.kind === "blank" && intent !== "background") {
    const blank =
      state.tabs.find((tab) => tab.id === state.activeTabId && reusable(tab)) ??
      state.tabs.find(reusable);
    if (blank !== undefined) return activate(state, blank.id);
    if (active.place.kind === "customize") {
      return replaceTab(state, { ...active, place: blankPlace(), preview: false });
    }
    const created: WindowTab = { id: createId(), place: blankPlace(), preview: false };
    return activate({ ...state, tabs: [...state.tabs, created] }, created.id);
  }

  if (intent === "background") {
    const created: WindowTab = { id: createId(), place, preview: false };
    return { ...state, tabs: state.tabs.toSpliced(afterActive, 0, created) };
  }

  if (intent === "permanent") {
    if (reusable(active)) {
      return replaceTab(state, { ...active, place, preview: false });
    }
    const created: WindowTab = { id: createId(), place, preview: false };
    return activate({ ...state, tabs: state.tabs.toSpliced(afterActive, 0, created) }, created.id);
  }

  const replaced = state.tabs.find((tab) => tab.preview);
  const slot = reusable(active) ? active : replaced;
  const tab: WindowTab = { id: slot?.id ?? createId(), place, preview: true };
  const placed =
    slot === undefined
      ? { ...state, tabs: state.tabs.toSpliced(afterActive, 0, tab) }
      : replaceTab(state, tab);
  const cleaned =
    replaced === undefined || replaced === slot
      ? placed
      : removeTabs(placed, new Set([replaced.id]), state.closed, createId);
  return activate(cleaned, tab.id);
}

export function reduceTabs(
  state: WindowTabsState,
  action: TabAction,
  createId: () => string,
  drafted: DraftedTab = NONE_DRAFTED,
): WindowTabsState {
  switch (action.kind) {
    case "open":
      return openPlace(state, action.place, action.intent, createId, drafted);
    case "new-tab":
      return openPlace(state, blankPlace(), "permanent", createId, drafted);
    case "keep-tab": {
      const target = state.tabs.find((tab) => tab.id === action.tabId);
      return target?.preview === true ? replaceTab(state, { ...target, preview: false }) : state;
    }
    case "close-tab":
      return closeTabs(state, new Set([action.tabId]), createId, drafted);
    case "reopen-tab": {
      const last = state.closed[0];
      if (last === undefined) return state;
      const rest: WindowTabsState = { ...state, closed: state.closed.slice(1) };
      if (rest.tabs.some((tab) => samePlace(tab.place, last.tab.place))) {
        return openPlace(rest, last.tab.place, "permanent", createId, drafted);
      }
      const at = Math.min(last.index, rest.tabs.length);
      return activate({ ...rest, tabs: rest.tabs.toSpliced(at, 0, last.tab) }, last.tab.id);
    }
    case "activate-tab":
      return state.tabs.some((tab) => tab.id === action.tabId)
        ? activate(state, action.tabId)
        : state;
    case "activate-index": {
      const target = state.tabs[action.index];
      return target === undefined ? state : activate(state, target.id);
    }
    case "cycle-tab": {
      const index = state.tabs.findIndex((tab) => tab.id === state.activeTabId);
      const target = state.tabs[(index + action.step + state.tabs.length) % state.tabs.length];
      return target === undefined ? state : activate(state, target.id);
    }
    case "close-chats": {
      const gone = new Set(
        state.tabs
          .filter((tab) => tab.place.kind === "chat" && action.chatIds.has(tab.place.chatId))
          .map((tab) => tab.id),
      );
      return removeTabs(state, gone, state.closed, createId);
    }
    default: {
      const _exhaustive: never = action;
      return _exhaustive;
    }
  }
}

export function resolveTabShortcut(
  event: Pick<
    KeyboardEvent,
    | "key"
    | "code"
    | "metaKey"
    | "ctrlKey"
    | "altKey"
    | "shiftKey"
    | "defaultPrevented"
    | "isComposing"
  >,
  mac: boolean,
): Extract<TabAction, { readonly kind: "activate-index" | "cycle-tab" }> | undefined {
  if (event.defaultPrevented || event.isComposing) return undefined;
  const primary = mac ? event.metaKey : event.ctrlKey;
  const digit = /^Digit([1-9])$/.exec(event.code)?.[1];

  if (digit !== undefined && primary && !event.altKey && !event.shiftKey) {
    return { kind: "activate-index", index: Number(digit) - 1 };
  }
  if (event.key === "Tab" && event.ctrlKey && !event.metaKey && !event.altKey) {
    return { kind: "cycle-tab", step: event.shiftKey ? -1 : 1 };
  }
  if (
    (event.key === "ArrowRight" || event.key === "ArrowLeft") &&
    primary &&
    event.altKey &&
    !event.shiftKey
  ) {
    return { kind: "cycle-tab", step: event.key === "ArrowRight" ? 1 : -1 };
  }
  return undefined;
}

export function buildTabItems(
  state: WindowTabsState,
  chats: readonly ChatsRow[],
  blockedChatIds?: ReadonlySet<IdChat>,
): readonly TabItemView[] {
  const byId = new Map(chats.map((chat) => [chat.id, chat]));

  return state.tabs.map((tab): TabItemView => {
    const chatId = tab.place.kind === "chat" ? tab.place.chatId : undefined;
    const row = chatId === undefined ? undefined : byId.get(chatId);
    return {
      id: tab.id,
      title:
        tab.place.kind === "customize"
          ? "Customize"
          : row === undefined
            ? "New Chat"
            : chatDisplayTitle(row),
      chatId,
      icon: PLACE_ICONS[tab.place.kind],
      preview: tab.preview,
      ...(row === undefined
        ? {}
        : {
            mark: { state: taskStateForChat(row, blockedChatIds), unread: row.unread === true },
            chat: {
              pinned: row.pinned === true,
              folder: row.folder,
              subagent: row.parent !== undefined,
            },
          }),
    };
  });
}
