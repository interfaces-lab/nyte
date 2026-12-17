import { Type } from "typebox";
import type { Static } from "typebox";
import { Value } from "typebox/value";
import { applyDeskOps } from "../layout/desk.ts";
import type { Desk, DeskOp } from "../layout/desk.ts";
import { parseLayout } from "../layout/stored.ts";
import { createLayout, listPanes } from "../layout/tree.ts";
import type { Layout } from "../layout/tree.ts";
import { deskLayout, EMPTY_PRESENTATION, renumberLayout } from "./chat-layout.ts";
import type { ChatPane, LayoutChange } from "./chat-layout.ts";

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

/** A tab of chat panes as the window kept it before desks. */
export interface StoredTab {
  readonly id: string;
  readonly layout: Layout<ChatPane>;
}

/**
 * The tab strip a window kept in local storage before its tabs moved to the desk: its chat tabs,
 * without the Customize page, and the one that was showing.
 */
export interface StoredStrip {
  readonly tabs: readonly StoredTab[];
  readonly activeTabId: string;
}

function restoreTab(tab: StoredTabV2): StoredTab | undefined {
  const view = tab.view;

  if (view.kind === "customize") return undefined;
  const layout = parseLayout(view.layout, storedPane);

  return layout === undefined ? undefined : { id: tab.id, layout };
}

function migrateTab(tab: StoredTabV1): StoredTab | undefined {
  const place = tab.place;

  if (place.kind === "customize") return undefined;
  const content: ChatPane =
    place.kind === "chat"
      ? { kind: "chat", chat: place.chatId }
      : { kind: "draft", draft: tab.id, started_at: place.startedAt };

  return { id: tab.id, layout: createLayout(content, tab.id) };
}

/** A strip a window saved, version 1 or 2, or undefined when it doesn't read. */
export function parseStrip(stored: unknown): StoredStrip | undefined {
  if (Value.Check(stripSchemaV1, stored)) {
    return {
      tabs: stored.tabs.flatMap((tab) => migrateTab(tab) ?? []),
      activeTabId: stored.activeTabId,
    };
  }

  if (!Value.Check(stripSchema, stored)) return undefined;

  return {
    tabs: stored.tabs.flatMap((tab) => restoreTab(tab) ?? []),
    activeTabId: stored.activeTabId,
  };
}

type StorageArea = Pick<Storage, "getItem" | "removeItem">;

function localArea(): StorageArea | undefined {
  return globalThis.window === undefined ? undefined : window.localStorage;
}

/** The strip the main window kept before desks, read once to bring its layout to the desk. */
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

/** Lets the stored strip go once the desk holds its layout, so it is never read again. */
export function forgetStoredTabs(area: StorageArea | undefined = localArea()): void {
  area?.removeItem(STORAGE_KEY);
}

/**
 * Brings a stored strip to a desk that shows no chat yet, in one batch, as the window's one
 * layout: the tab that was showing, else the first that held chat panes, opens with new IDs, as
 * the old strip gave a tab's first pane the tab's own ID, and keeps its drafts by their IDs; the
 * desk's tabs close. The other tabs' chats stay in the sidebar, and a New Chat's typed text stays
 * with this device's drafts.
 */
export function importStrip(strip: StoredStrip, desk: Desk, createId: () => string): LayoutChange {
  const none: LayoutChange = { ops: [], local: EMPTY_PRESENTATION };
  const chats = desk.tabs.some((tab) =>
    listPanes(tab.layout.root).some((pane) => pane.content.kind === "chat"),
  );
  const kept = (strip.tabs.find((tab) => tab.id === strip.activeTabId) ?? strip.tabs[0])?.layout;

  if (chats || kept === undefined) return none;
  const layout = renumberLayout(kept, createId);
  const ops: DeskOp[] = [
    { kind: "tab.open", new_tab: { id: createId(), preview: false, layout: deskLayout(layout) } },
    ...desk.tabs.map((tab): DeskOp => ({ kind: "tab.close", tab: tab.id })),
  ];

  return applyDeskOps(desk, ops).kind === "ok" ? { ops, local: { focus: layout.focus } } : none;
}
