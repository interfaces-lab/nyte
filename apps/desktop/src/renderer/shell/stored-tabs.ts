import { toast } from "@nyte-ai/ui/toast";
import { Type } from "typebox";
import type { Static } from "typebox";
import { Value } from "typebox/value";
import { reduceTabs } from "./tab-state.ts";
import type { DraftedTab, TabAction, WindowTab, WindowTabsState } from "./tab-state.ts";

const STORAGE_KEY = "nyte.desktop.window.v1:tabs";

const SAVE_DELAY_MS = 250;

const strict = { additionalProperties: false } as const;

const placeSchema = Type.Union([
  Type.Object({ kind: Type.Literal("blank"), startedAt: Type.Number() }, strict),
  Type.Object({ kind: Type.Literal("chat"), chatId: Type.String({ pattern: "^chat_" }) }, strict),
  Type.Object(
    {
      kind: Type.Literal("customize"),
      section: Type.Optional(Type.String()),
      folder: Type.Optional(Type.String()),
    },
    strict,
  ),
]);

const tabSchema = Type.Object(
  { id: Type.String({ minLength: 1 }), place: placeSchema, preview: Type.Boolean() },
  strict,
);

const stripSchema = Type.Object(
  {
    version: Type.Literal(1),
    tabs: Type.Array(tabSchema, { minItems: 1 }),
    activeTabId: Type.String(),
    recent: Type.Array(Type.String()),
    closed: Type.Array(
      Type.Object({ tab: tabSchema, index: Type.Integer({ minimum: 0 }) }, strict),
    ),
  },
  strict,
);

type StoredStrip = Static<typeof stripSchema>;

type StoredTab = Static<typeof tabSchema>;

export function withoutPreviews(state: WindowTabsState, createId: () => string): WindowTabsState {
  return state.tabs
    .filter((tab) => tab.preview)
    .reduce(
      (current, tab) => ({
        ...reduceTabs(current, { kind: "close-tab", tabId: tab.id }, createId),
        closed: current.closed,
      }),
      state,
    );
}

function storeTab(tab: WindowTab): StoredTab {
  const place = tab.place;

  return {
    id: tab.id,
    preview: tab.preview,
    place:
      place.kind === "customize"
        ? {
            kind: "customize",
            ...(place.section === undefined ? {} : { section: place.section }),
            ...(place.folder === undefined ? {} : { folder: place.folder }),
          }
        : place,
  };
}

/**
 * Adapted from the old `tabs/stored-strip.ts` and the saving half of `tabs/window-tabs.ts`: the
 * window's tabs, which one is active, the order they were visited and the closed tabs Reopen
 * brings back, kept across relaunches. As in the old app a preview tab isn't kept: it closes as
 * the window is saved, as if the person had moved on.
 */
export function storeStrip(state: WindowTabsState): StoredStrip {
  return {
    version: 1,
    tabs: state.tabs.map(storeTab),
    activeTabId: state.activeTabId,
    recent: [...state.recent],
    closed: state.closed.map((closed) => ({ tab: storeTab(closed.tab), index: closed.index })),
  };
}

function restoreTab(tab: StoredTab): WindowTab {
  const place = tab.place;

  return {
    id: tab.id,
    preview: tab.preview,
    place:
      place.kind === "customize"
        ? { kind: "customize", section: place.section, folder: place.folder }
        : place.kind === "chat"
          ? { kind: "chat", chatId: place.chatId }
          : place,
  };
}

export function parseStrip(stored: unknown): WindowTabsState | undefined {
  if (!Value.Check(stripSchema, stored)) return undefined;
  const tabs = stored.tabs.map(restoreTab);
  const open = new Set(tabs.map((tab) => tab.id));

  if (open.size !== tabs.length) return undefined;
  const activeTabId = open.has(stored.activeTabId) ? stored.activeTabId : tabs[0]?.id;

  if (activeTabId === undefined) return undefined;

  return {
    tabs,
    activeTabId,
    recent: stored.recent.filter((id) => id !== activeTabId && open.has(id)),
    closed: stored.closed.map((closed) => ({ tab: restoreTab(closed.tab), index: closed.index })),
  };
}

type StorageArea = Pick<Storage, "getItem" | "setItem">;

function localArea(): StorageArea | undefined {
  return globalThis.window === undefined ? undefined : window.localStorage;
}

export function readStoredTabs(
  area: StorageArea | undefined = localArea(),
): WindowTabsState | undefined {
  try {
    const raw = area?.getItem(STORAGE_KEY) ?? null;

    return raw === null ? undefined : parseStrip(JSON.parse(raw));
  } catch {
    return undefined;
  }
}

export interface WindowTabsStore {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getSnapshot: () => WindowTabsState;
  readonly dispatch: (action: TabAction | ((state: WindowTabsState) => TabAction)) => void;
}

/**
 * The window's tabs outside React, so every change can be saved. `onChange` hears each change,
 * as the drafts of closed New Chat tabs are let go.
 */
export function windowTabsStore(
  initial: WindowTabsState,
  createId: () => string,
  options: {
    readonly area?: StorageArea;
    readonly drafted?: DraftedTab;
    readonly onChange?: (state: WindowTabsState) => void;
  } = {},
): WindowTabsStore {
  const listeners = new Set<() => void>();
  let state = initial;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const area = options.area;

  const flush = (): void => {
    clearTimeout(timer);
    timer = undefined;

    if (area === undefined) return;
    if (globalThis.window !== undefined) window.removeEventListener("pagehide", flush);
    const lasting = withoutPreviews(state, createId);

    try {
      area.setItem(STORAGE_KEY, JSON.stringify(storeStrip(lasting)));
    } catch {
      toast.add({
        type: "error",
        id: "storage-full",
        title: "Storage is full",
        description: "Some changes won't be kept after a reload.",
      });
    }
  };

  return {
    subscribe: (listener) => {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
    getSnapshot: () => state,
    dispatch: (action) => {
      const next = reduceTabs(
        state,
        typeof action === "function" ? action(state) : action,
        createId,
        options.drafted,
      );

      if (next === state) return;
      state = next;
      options.onChange?.(state);

      for (const listener of listeners) listener();

      if (area === undefined || timer !== undefined) return;
      timer = setTimeout(flush, SAVE_DELAY_MS);

      if (globalThis.window !== undefined) window.addEventListener("pagehide", flush);
    },
  };
}
