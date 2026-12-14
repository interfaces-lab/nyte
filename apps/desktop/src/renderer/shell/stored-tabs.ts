import { Type } from "typebox";
import type { Static } from "typebox";
import { Value } from "typebox/value";
import { applyDeskOps } from "../layout/desk.ts";
import type { Desk, DeskOp } from "../layout/desk.ts";
import { parseLayout } from "../layout/stored.ts";
import { createLayout, listPanes } from "../layout/tree.ts";
import type { Layout } from "../layout/tree.ts";
import {
  CUSTOMIZE_TAB_ID,
  deskLayout,
  openDeskChats,
  renumberLayout,
  untouchedPanes,
  withoutChats,
} from "./tab-state.ts";
import type {
  ChatPane,
  ClosedTab,
  CustomizePlace,
  DraftedTab,
  TabsChange,
  TabsPresentation,
} from "./tab-state.ts";

const STORAGE_KEY = "nyte.desktop.window.v1:tabs";

const strict = { additionalProperties: false } as const;

const customizeSchema = Type.Object(
  {
    kind: Type.Literal("customize"),
    section: Type.Optional(Type.String()),
    folder: Type.Optional(Type.String()),
  },
  strict,
);

const chatPaneSchema = Type.Union([
  Type.Object(
    { kind: Type.Literal("blank"), draft: Type.String({ minLength: 1 }), startedAt: Type.Number() },
    strict,
  ),
  Type.Object({ kind: Type.Literal("chat"), chatId: Type.String({ pattern: "^chat_" }) }, strict),
]);

function storedPane(value: unknown): ChatPane | undefined {
  if (!Value.Check(chatPaneSchema, value)) return undefined;

  return value.kind === "chat"
    ? { kind: "chat", chat: value.chatId }
    : { kind: "draft", draft: value.draft, started_at: value.startedAt };
}

const viewSchema = Type.Union([
  customizeSchema,
  Type.Object({ kind: Type.Literal("chats"), layout: Type.Unknown() }, strict),
]);

const tabSchema = Type.Object(
  { id: Type.String({ minLength: 1 }), view: viewSchema, preview: Type.Boolean() },
  strict,
);

const stripFields = {
  activeTabId: Type.String(),
  recent: Type.Array(Type.String()),
};

const stripSchema = Type.Object(
  {
    version: Type.Literal(2),
    tabs: Type.Array(tabSchema, { minItems: 1 }),
    ...stripFields,
    closed: Type.Array(
      Type.Object({ tab: tabSchema, index: Type.Integer({ minimum: 0 }) }, strict),
    ),
  },
  strict,
);

const placeSchemaV1 = Type.Union([
  Type.Object({ kind: Type.Literal("blank"), startedAt: Type.Number() }, strict),
  Type.Object({ kind: Type.Literal("chat"), chatId: Type.String({ pattern: "^chat_" }) }, strict),
  customizeSchema,
]);

const tabSchemaV1 = Type.Object(
  { id: Type.String({ minLength: 1 }), place: placeSchemaV1, preview: Type.Boolean() },
  strict,
);

const stripSchemaV1 = Type.Object(
  {
    version: Type.Literal(1),
    tabs: Type.Array(tabSchemaV1, { minItems: 1 }),
    ...stripFields,
    closed: Type.Array(
      Type.Object({ tab: tabSchemaV1, index: Type.Integer({ minimum: 0 }) }, strict),
    ),
  },
  strict,
);

type StoredTabV2 = Static<typeof tabSchema>;

type StoredTabV1 = Static<typeof tabSchemaV1>;

/** A tab as the window kept it before desks: chat panes, or the Customize page. */
export interface StoredTab {
  readonly id: string;
  readonly view: { readonly kind: "chats"; readonly layout: Layout<ChatPane> } | CustomizePlace;
}

/** The tab strip a window kept in local storage before its tabs moved to the desk. */
export interface StoredStrip {
  readonly tabs: readonly StoredTab[];
  readonly activeTabId: string;
  readonly recent: readonly string[];
  readonly closed: readonly { readonly tab: StoredTab; readonly index: number }[];
}

function restoreTab(tab: StoredTabV2): StoredTab | undefined {
  const view = tab.view;

  if (view.kind === "customize") {
    return {
      id: tab.id,
      view: { kind: "customize", section: view.section, folder: view.folder },
    };
  }

  const layout = parseLayout(view.layout, storedPane);

  return layout === undefined ? undefined : { id: tab.id, view: { kind: "chats", layout } };
}

function migrateTab(tab: StoredTabV1): StoredTab {
  const place = tab.place;

  if (place.kind === "customize") {
    return {
      id: tab.id,
      view: { kind: "customize", section: place.section, folder: place.folder },
    };
  }

  const content: ChatPane =
    place.kind === "chat"
      ? { kind: "chat", chat: place.chatId }
      : { kind: "draft", draft: tab.id, started_at: place.startedAt };

  return { id: tab.id, view: { kind: "chats", layout: createLayout(content, tab.id) } };
}

/** A strip a window saved, version 1 or 2, or undefined when it doesn't read. */
export function parseStrip(stored: unknown): StoredStrip | undefined {
  if (Value.Check(stripSchemaV1, stored)) {
    return {
      tabs: stored.tabs.map(migrateTab),
      activeTabId: stored.activeTabId,
      recent: stored.recent,
      closed: stored.closed.map((closed) => ({ tab: migrateTab(closed.tab), index: closed.index })),
    };
  }

  if (!Value.Check(stripSchema, stored)) return undefined;

  return {
    tabs: stored.tabs.flatMap((tab) => restoreTab(tab) ?? []),
    activeTabId: stored.activeTabId,
    recent: stored.recent,
    closed: stored.closed.flatMap((closed) => {
      const tab = restoreTab(closed.tab);

      return tab === undefined ? [] : [{ tab, index: closed.index }];
    }),
  };
}

type StorageArea = Pick<Storage, "getItem" | "removeItem">;

function localArea(): StorageArea | undefined {
  return globalThis.window === undefined ? undefined : window.localStorage;
}

/** The strip the main window kept before desks, read once to bring its tabs to the desk. */
export function readStoredTabs(
  area: StorageArea | undefined = localArea(),
): StoredStrip | undefined {
  try {
    const raw = area?.getItem(STORAGE_KEY) ?? null;

    return raw === null ? undefined : parseStrip(JSON.parse(raw));
  } catch {
    return undefined;
  }
}

/** Lets the stored strip go once the desk holds the tabs, so it is never read again. */
export function forgetStoredTabs(area: StorageArea | undefined = localArea()): void {
  area?.removeItem(STORAGE_KEY);
}

/**
 * Brings a stored strip to a desk that shows no chat yet, in one batch: each chat tab opens with new
 * IDs, as the old strip gave a tab's first pane the tab's own ID, and keeps its drafts by their IDs.
 * A tab that no longer fits the desk is left out, as are the desk's untouched New Chat tabs. Which
 * tab was active, the visit order, Reopen and Customize come back on this device.
 */
export function importStrip(
  strip: StoredStrip,
  desk: Desk,
  createId: () => string,
  drafted: DraftedTab,
): TabsChange {
  const closed: readonly ClosedTab[] = strip.closed.map((entry) => ({
    tab: { ...entry.tab, preview: false },
    index: entry.index,
  }));
  const customize = strip.tabs.flatMap((tab) =>
    tab.view.kind === "customize" ? [tab.view] : [],
  )[0];
  const seeded: TabsPresentation = {
    activeTabId: "",
    recent: [],
    closed,
    focus: new Map(),
    customize,
  };

  if (openDeskChats(desk).size > 0) return { ops: [], local: seeded };
  const untouched = desk.tabs.flatMap((tab) =>
    untouchedPanes(listPanes(tab.layout.root), drafted) ? [tab.id] : [],
  );
  const ids = new Map<string, string>([[CUSTOMIZE_TAB_ID, CUSTOMIZE_TAB_ID]]);
  const focus = new Map<string, readonly string[]>();
  let current = desk;
  const ops: DeskOp[] = [];

  for (const tab of strip.tabs) {
    if (tab.view.kind === "customize") {
      ids.set(tab.id, CUSTOMIZE_TAB_ID);
      continue;
    }

    const kept = withoutChats(tab.view.layout, openDeskChats(current));

    if (kept === undefined) continue;
    const layout = renumberLayout(kept, createId);
    const id = createId();
    const op: DeskOp = {
      kind: "tab.open",
      new_tab: { id, preview: false, layout: deskLayout(layout) },
    };
    const result = applyDeskOps(current, [op]);

    if (result.kind === "error") continue;
    current = result.desk;
    ops.push(op);
    ids.set(tab.id, id);
    focus.set(id, layout.focus);
  }

  if (ops.length === 0) return { ops: [], local: seeded };
  const closing = untouched.map((tab): DeskOp => ({ kind: "tab.close", tab }));
  const mapped = (id: string): string[] => {
    const next = ids.get(id);

    return next === undefined ? [] : [next];
  };
  const local: TabsPresentation = {
    ...seeded,
    activeTabId: mapped(strip.activeTabId)[0] ?? "",
    recent: strip.recent.flatMap(mapped),
    focus,
  };
  return { ops: [...ops, ...closing], local };
}
