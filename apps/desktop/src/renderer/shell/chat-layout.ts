import type { ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import { taskStateForChat } from "@nyte-ai/sdk/view";
import type { TaskState } from "@nyte-ai/sdk/view";
import type { ChatPaneContent, Desk, DeskLayout, DeskOp, DeskTab } from "../layout/desk.ts";
import { findGroup, firstPane, listGroups, listPanes, visibleGroups } from "../layout/tree.ts";
import type { Edge, Layout, LayoutAction, LayoutRules, PaneNode } from "../layout/tree.ts";

export type ChatPane = ChatPaneContent;

export type ChatLayout = Layout<ChatPane>;

export interface WindowLayout {
  readonly tabId: string;
  readonly layout: ChatLayout;
}

export type OpenPlace =
  | { readonly kind: "chat"; readonly chatId: IdChat }
  | { readonly kind: "blank" }
  | { readonly kind: "draft"; readonly draft: string; readonly startedAt: number };

export interface LayoutPresentation {
  readonly focus: readonly string[];
}

export interface LayoutSource {
  readonly desk: Desk;
  readonly local: LayoutPresentation;
}

export interface LayoutChange {
  readonly ops: readonly DeskOp[];
  readonly local: LayoutPresentation;
}

export interface ChatDrop {
  readonly chatId: IdChat;
  readonly pane: string;
  readonly edge: Edge | "center";
}

export type ChatLayoutAction =
  | { readonly kind: "open"; readonly place: OpenPlace }
  | { readonly kind: "split"; readonly edge: Edge; readonly pane?: string }
  | { readonly kind: "close-pane"; readonly pane: string }
  | { readonly kind: "detach-pane"; readonly pane: string }
  | { readonly kind: "pane"; readonly action: LayoutAction<ChatPane> }
  | ({ readonly kind: "drop-chat" } & ChatDrop);

export interface PaneMenu {
  readonly id: IdChat;
  readonly pinned: boolean;
  readonly pinnable: boolean;
  readonly forkable: boolean;
  readonly folder: string | undefined;
}

export const MAX_CHAT_PANES = 6;

export const CHAT_PANE_MIN_WIDTH = 320;

export const EMPTY_PRESENTATION: LayoutPresentation = { focus: [] };

const RUNNING: ReadonlySet<TaskState> = new Set(["working", "retrying", "waiting"]);

export function paneMenu(
  row: ChatsRow | undefined,
  blockedChatIds?: ReadonlySet<IdChat>,
): PaneMenu | undefined {
  if (row === undefined) return undefined;

  return {
    id: row.id,
    pinned: row.pinned === true,
    pinnable: row.parent === undefined,
    forkable: !RUNNING.has(taskStateForChat(row, blockedChatIds)),
    folder: row.folder,
  };
}

export type DraftedPane = (draft: string) => boolean;

export function chatRules(createId: () => string): LayoutRules<ChatPane> {
  return {
    identify: (content) => (content.kind === "chat" ? content.chat : undefined),
    newId: createId,
    canPlace: ({ source, place, root }) => {
      if (place.kind !== "beside") return false;
      const groups = listGroups(root);
      const lone = groups.some((group) => group.kind === "pane" && group.id === source.id);

      return groups.length + (lone ? 0 : 1) <= MAX_CHAT_PANES;
    },
  };
}

function withFocus<C>(layout: DeskLayout<C>, focus: readonly string[]): Layout<C> {
  const ids = listPanes(layout.root).map((pane) => pane.id);
  const known = focus.filter((id) => ids.includes(id));
  const ordered = [...known, ...ids.filter((id) => !known.includes(id))];
  const zoom = layout.zoom ?? null;
  const fallback = firstPane(layout.root).id;
  const shown = new Set(
    visibleGroups({ root: layout.root, zoom, focus: [fallback] }).map((group) => group.id),
  );
  const head =
    ordered.find((id) => shown.has(findGroup(layout.root, id)?.id ?? "")) ?? ordered[0] ?? fallback;

  return { root: layout.root, zoom, focus: [head, ...ordered.filter((id) => id !== head)] };
}

const shownLayouts = new WeakMap<
  DeskTab,
  { readonly focus: readonly string[]; readonly shown: WindowLayout }
>();

export function windowLayout(source: LayoutSource): WindowLayout | undefined {
  const [tab] = source.desk.tabs;

  if (tab === undefined) return undefined;
  const { focus } = source.local;
  const known = shownLayouts.get(tab);

  if (known?.focus === focus) return known.shown;
  const shown: WindowLayout = { tabId: tab.id, layout: withFocus(tab.layout, focus) };

  shownLayouts.set(tab, { focus, shown });

  return shown;
}

export function untouchedPane(pane: PaneNode<ChatPane>, drafted: DraftedPane): boolean {
  return pane.content.kind === "draft" && !drafted(pane.content.draft);
}

export function listDraftPanes(layout: ChatLayout): readonly {
  readonly pane: string;
  readonly draft: string;
  readonly startedAt: number;
}[] {
  return listPanes(layout.root).flatMap((pane) =>
    pane.content.kind === "draft"
      ? [{ pane: pane.id, draft: pane.content.draft, startedAt: pane.content.started_at ?? 0 }]
      : [],
  );
}

export function findChatPane(layout: ChatLayout, chatId: IdChat): string | undefined {
  return listPanes(layout.root).find(
    (pane) => pane.content.kind === "chat" && pane.content.chat === chatId,
  )?.id;
}

export function resolveLayoutShortcut(
  event: Pick<
    KeyboardEvent,
    "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "defaultPrevented" | "isComposing"
  >,
  mac: boolean,
): Extract<ChatLayoutAction, { readonly kind: "split" }> | undefined {
  if (event.defaultPrevented || event.isComposing) return undefined;
  const primary = mac ? event.metaKey : event.ctrlKey;

  if (event.code === "KeyD" && primary && !event.altKey) {
    return { kind: "split", edge: event.shiftKey ? "bottom" : "end" };
  }

  return undefined;
}
