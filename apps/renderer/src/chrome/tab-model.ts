import type { IdChat } from "@nyte-ai/sdk/server";

export type TabPlace = { readonly kind: "blank" } | { readonly kind: "chat"; readonly chatId: IdChat };

export interface WindowTab {
  readonly id: string;
  readonly place: TabPlace;
  readonly preview: boolean;
}

export interface LastingWindowTab extends WindowTab {
  readonly preview: false;
}

export interface ClosedWindowTab {
  readonly tab: LastingWindowTab;
  readonly index: number;
}

export interface WindowTabsState {
  readonly tabs: readonly WindowTab[];
  readonly activeTabId: string;
  readonly recent: readonly string[];
  readonly closed: readonly ClosedWindowTab[];
}

export type OpenTabIntent = "preview" | "permanent" | "background" | "next-to-parent";

export type WindowTabAction =
  | {
      readonly kind: "open";
      readonly place: TabPlace;
      readonly target: OpenTabIntent | "here";
    }
  | { readonly kind: "new-tab" }
  | { readonly kind: "keep-tab"; readonly tabId: string }
  | { readonly kind: "close-tab"; readonly tabId: string }
  | { readonly kind: "close-others"; readonly tabId: string }
  | { readonly kind: "close-right"; readonly tabId: string }
  | { readonly kind: "reopen-tab" }
  | { readonly kind: "activate-tab"; readonly tabId: string }
  | { readonly kind: "activate-index"; readonly index: number }
  | { readonly kind: "cycle-tab"; readonly step: 1 | -1 }
  | { readonly kind: "reorder"; readonly tabIds: readonly string[]; readonly tabId: string }
  | { readonly kind: "forget-closed"; readonly gone: ReadonlySet<IdChat> }
  | { readonly kind: "close-chats"; readonly chatIds: ReadonlySet<IdChat> };

export type TabShortcutAction =
  | { readonly kind: "activate-index"; readonly index: number }
  | { readonly kind: "cycle-tab"; readonly step: 1 | -1 };

const BLANK: TabPlace = { kind: "blank" };
const CLOSED_LIMIT = 25;
const RECENT_LIMIT = 50;

export function initialWindowTabs(id: string): WindowTabsState {
  return {
    tabs: [{ id, place: BLANK, preview: false }],
    activeTabId: id,
    recent: [],
    closed: [],
  };
}

export function activeWindowTab(state: WindowTabsState): WindowTab {
  const tab = state.tabs.find((candidate) => candidate.id === state.activeTabId) ?? state.tabs[0];

  if (tab === undefined) throw new Error("A window always holds a tab.");

  return tab;
}

function keep(tab: WindowTab): LastingWindowTab {
  return { ...tab, preview: false };
}

function withTab(state: WindowTabsState, tab: WindowTab): WindowTabsState {
  return {
    ...state,
    tabs: state.tabs.map((candidate) => (candidate.id === tab.id ? tab : candidate)),
  };
}

function keepTab(state: WindowTabsState, tabId: string): WindowTabsState {
  const tab = state.tabs.find((candidate) => candidate.id === tabId);

  return tab?.preview === true ? withTab(state, keep(tab)) : state;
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

function insertTab(state: WindowTabsState, tab: WindowTab, at: number): WindowTabsState {
  return { ...state, tabs: state.tabs.toSpliced(at, 0, tab) };
}

function afterActive(state: WindowTabsState): number {
  return state.tabs.findIndex((tab) => tab.id === state.activeTabId) + 1;
}

function showingBlank(tab: WindowTab): boolean {
  return tab.place.kind === "blank";
}

function showingPlace(tab: WindowTab, place: TabPlace): boolean {
  return (
    tab.place.kind === "chat" && place.kind === "chat" && tab.place.chatId === place.chatId
  );
}

function openBlank(state: WindowTabsState, createId: () => string): WindowTabsState {
  const waiting =
    state.tabs.find((tab) => tab.id === state.activeTabId && showingBlank(tab)) ??
    state.tabs.find(showingBlank);

  if (waiting !== undefined) return activate(state, waiting.id);
  const id = createId();

  return activate(insertTab(state, { id, place: BLANK, preview: false }, state.tabs.length), id);
}

function openTab(
  state: WindowTabsState,
  place: TabPlace,
  shown: boolean,
  createId: () => string,
): WindowTabsState {
  const tab: WindowTab = { id: createId(), place, preview: false };
  const opened = insertTab(state, tab, afterActive(state));

  return shown ? activate(opened, tab.id) : opened;
}

function openPreview(
  state: WindowTabsState,
  place: TabPlace,
  target: "preview" | "next-to-parent",
  createId: () => string,
): WindowTabsState {
  const active = activeWindowTab(state);
  const replaced = state.tabs.find((tab) => tab.preview);
  const slot = showingBlank(active) ? active : target === "preview" ? replaced : undefined;

  const tab: WindowTab = {
    id: slot?.id ?? createId(),
    place,
    preview: true,
  };

  const placed =
    slot === undefined ? insertTab(state, tab, afterActive(state)) : withTab(state, tab);

  const kept =
    replaced === undefined || replaced === slot
      ? placed
      : removeTabs(placed, new Set([replaced.id]), state.closed, createId);

  return activate(kept, tab.id);
}

function openPlace(
  state: WindowTabsState,
  place: TabPlace,
  target: OpenTabIntent | "here",
  createId: () => string,
): WindowTabsState {
  const existing = state.tabs.find((tab) => showingPlace(tab, place));

  if (existing !== undefined) {
    if (target === "background") return state;

    return activate(target === "permanent" ? keepTab(state, existing.id) : state, existing.id);
  }

  if (target === "here") {
    const active = activeWindowTab(state);

    return withTab(state, { ...active, place, preview: false });
  }

  if (place.kind === "blank" && target !== "background") return openBlank(state, createId);

  if (target === "background") return openTab(state, place, false, createId);

  if (target === "permanent") {
    const active = activeWindowTab(state);

    return showingBlank(active)
      ? withTab(state, { ...active, place, preview: false })
      : openTab(state, place, true, createId);
  }

  const parentKept = target === "next-to-parent" ? keepTab(state, state.activeTabId) : state;

  return openPreview(parentKept, place, target, createId);
}

function removeTabs(
  state: WindowTabsState,
  tabIds: ReadonlySet<string>,
  closed: readonly ClosedWindowTab[],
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
  const stays = (tab: WindowTab): boolean => !tabIds.has(tab.id);

  const next =
    remaining.recent[0] ??
    state.tabs.slice(index + 1).find(stays)?.id ??
    state.tabs.slice(0, index).findLast(stays)?.id;

  if (next !== undefined) {
    return {
      ...remaining,
      activeTabId: next,
      recent: remaining.recent.filter((id) => id !== next),
    };
  }

  const fresh: WindowTab = { id: createId(), place: BLANK, preview: false };

  return { ...remaining, tabs: [fresh], activeTabId: fresh.id };
}

function closeTabs(
  state: WindowTabsState,
  tabIds: ReadonlySet<string>,
  createId: () => string,
): WindowTabsState {
  const leaving = state.tabs.flatMap((tab, index) =>
    tabIds.has(tab.id) && !showingBlank(tab) ? [{ tab: keep(tab), index }] : [],
  );

  return removeTabs(
    state,
    tabIds,
    [...leaving.toReversed(), ...state.closed].slice(0, CLOSED_LIMIT),
    createId,
  );
}

function reopenTab(state: WindowTabsState, createId: () => string): WindowTabsState {
  const last = state.closed[0];

  if (last === undefined) return state;
  const rest: WindowTabsState = { ...state, closed: state.closed.slice(1) };

  if (rest.tabs.some((tab) => showingPlace(tab, last.tab.place))) {
    return openPlace(rest, last.tab.place, "permanent", createId);
  }

  return activate(
    insertTab(rest, last.tab, Math.min(last.index, rest.tabs.length)),
    last.tab.id,
  );
}

export function withoutPreviewTabs(
  state: WindowTabsState,
  createId: () => string,
): WindowTabsState {
  const previews = state.tabs.filter((tab) => tab.preview).map((tab) => tab.id);

  return removeTabs(state, new Set(previews), state.closed, createId);
}

export function reduceWindowTabs(
  state: WindowTabsState,
  action: WindowTabAction,
  createId: () => string,
): WindowTabsState {
  switch (action.kind) {
    case "open":
      return openPlace(state, action.place, action.target, createId);
    case "new-tab":
      return openBlank(state, createId);
    case "keep-tab":
      return keepTab(state, action.tabId);
    case "close-tab":
      return closeTabs(state, new Set([action.tabId]), createId);
    case "close-others":
      return closeTabs(
        state,
        new Set(state.tabs.filter((tab) => tab.id !== action.tabId).map((tab) => tab.id)),
        createId,
      );
    case "close-right": {
      const index = state.tabs.findIndex((tab) => tab.id === action.tabId);

      if (index === -1) return state;

      return closeTabs(state, new Set(state.tabs.slice(index + 1).map((tab) => tab.id)), createId);
    }
    case "reopen-tab":
      return reopenTab(state, createId);
    case "activate-tab":
      return state.tabs.some((tab) => tab.id === action.tabId)
        ? activate(state, action.tabId)
        : state;
    case "activate-index": {
      const tab = state.tabs[action.index];

      return tab === undefined ? state : activate(state, tab.id);
    }
    case "cycle-tab": {
      const index = state.tabs.findIndex((tab) => tab.id === state.activeTabId);
      const tab = state.tabs[(index + action.step + state.tabs.length) % state.tabs.length];

      return tab === undefined ? state : activate(state, tab.id);
    }
    case "reorder": {
      const tabs = action.tabIds.flatMap((id) => state.tabs.filter((tab) => tab.id === id));

      return tabs.length === state.tabs.length ? keepTab({ ...state, tabs }, action.tabId) : state;
    }
    case "forget-closed": {
      const closed = state.closed.filter(
        ({ tab }) => tab.place.kind !== "chat" || !action.gone.has(tab.place.chatId),
      );

      return closed.length === state.closed.length ? state : { ...state, closed };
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
    "key" | "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "defaultPrevented" | "isComposing"
  >,
  mac: boolean,
): TabShortcutAction | undefined {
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
