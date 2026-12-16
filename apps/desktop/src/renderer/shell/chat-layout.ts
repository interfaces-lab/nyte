import type { ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import { taskStateForChat } from "@nyte-ai/sdk/view";
import type { TaskState } from "@nyte-ai/sdk/view";
import type { ChatPaneContent, Desk, DeskLayout, DeskOp, DeskTab } from "../layout/desk.ts";
import { findGroup, firstPane, listGroups, listPanes, visibleGroups } from "../layout/tree.ts";
import type {
  Edge,
  Layout,
  LayoutAction,
  LayoutNode,
  LayoutRules,
  PaneNode,
  SplitChild,
} from "../layout/tree.ts";

/** What a chat pane shows, as the desk keeps it: a chat, or a New Chat whose text stays on this device. */
export type ChatPane = ChatPaneContent;

/** The window's chat panes as it shows them: the desk's tree with this device's focus order. */
export type ChatLayout = Layout<ChatPane>;

/**
 * The window's one chat layout. The server's desk still holds a list of tabs; the window keeps
 * exactly one of them and works inside it.
 */
export interface WindowLayout {
  /** The desk tab that holds the layout, which every desk op names. */
  readonly tabId: string;
  readonly layout: ChatLayout;
}

/** What the window opens: a chat, a New Chat, or a New Chat draft this device kept. */
export type OpenPlace =
  | { readonly kind: "chat"; readonly chatId: IdChat }
  | { readonly kind: "blank" }
  | { readonly kind: "draft"; readonly draft: string; readonly startedAt: number };

/** What this device keeps of the layout and never sends: the panes by ID, most recently focused first. */
export interface LayoutPresentation {
  readonly focus: readonly string[];
}

/** The window's layout at its source: the desk, shared by every device, and this device's focus. */
export interface LayoutSource {
  readonly desk: Desk;
  readonly local: LayoutPresentation;
}

/** An action's effect: the ops for the desk, in order, and this device's new focus. */
export interface LayoutChange {
  readonly ops: readonly DeskOp[];
  readonly local: LayoutPresentation;
}

/** A chat dropped on a pane: in its place at the centre, or beside it at an edge. */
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

/** The chat actions the menu on a pane's title offers. */
export interface PaneMenu {
  readonly id: IdChat;
  readonly pinned: boolean;
  /** A subagent's chat can't be pinned: the sidebar doesn't list it, so a pin would show nowhere. */
  readonly pinnable: boolean;
  /** A chat whose run is going can't be forked: the copy would end inside that run. */
  readonly forkable: boolean;
  readonly folder: string | undefined;
}

/** The most chat panes the window shows: past six a chat has too little room to read. */
export const MAX_CHAT_PANES = 6;

/** The narrowest a chat pane gets before the layout shares a shortage. */
export const CHAT_PANE_MIN_WIDTH = 320;

export const EMPTY_PRESENTATION: LayoutPresentation = { focus: [] };

const RUNNING: ReadonlySet<TaskState> = new Set(["working", "retrying", "waiting"]);

/** What the menu on a chat pane's title offers, or undefined when the pane shows no listed chat. */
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

/** Whether a New Chat's draft holds typed text on this device, by its draft ID. */
export type DraftedPane = (draft: string) => boolean;

/**
 * The one rule for chat panes, the desk's: no stacks, and at most six groups once the pane is
 * placed. A pane already alone in its group adds none when it moves.
 */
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

/** A layout as the desk keeps it: the tree and the zoom, without this device's focus. */
export function deskLayout<C>(layout: Layout<C>): DeskLayout<C> {
  return layout.zoom === null ? { root: layout.root } : { root: layout.root, zoom: layout.zoom };
}

const shownLayouts = new WeakMap<
  DeskTab,
  { readonly focus: readonly string[]; readonly shown: WindowLayout }
>();

/**
 * The layout a window shows: its desk's first tab, with the panes this device focused, most
 * recent first, then the rest in tree order. The head is always a pane that shows, so a pane
 * another device closed, folded or zoomed away hands the focus to the one focused before it.
 * Undefined while the desk holds no tab.
 */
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

/** A pane is a New Chat with nothing typed, which the next New Chat takes. */
export function untouchedPane(pane: PaneNode<ChatPane>, drafted: DraftedPane): boolean {
  return pane.content.kind === "draft" && !drafted(pane.content.draft);
}

/** Every New Chat pane of a layout. */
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

/** The pane that shows a chat, or undefined. */
export function findChatPane(layout: ChatLayout, chatId: IdChat): string | undefined {
  return listPanes(layout.root).find(
    (pane) => pane.content.kind === "chat" && pane.content.chat === chatId,
  )?.id;
}

/** The same layout with a new ID for every node, the focus order kept. */
export function renumberLayout<C>(layout: Layout<C>, createId: () => string): Layout<C> {
  const ids = new Map<string, string>();
  const fresh = (id: string): string => {
    const known = ids.get(id);

    if (known !== undefined) return known;
    const next = createId();

    ids.set(id, next);

    return next;
  };
  const pane = (node: PaneNode<C>): PaneNode<C> => ({ ...node, id: fresh(node.id) });
  const child = (entry: SplitChild<C>): SplitChild<C> => ({ ...entry, node: walk(entry.node) });
  const walk = (node: LayoutNode<C>): LayoutNode<C> => {
    if (node.kind === "pane") return pane(node);

    if (node.kind === "stack") {
      const [first, second, ...rest] = node.panes;

      return {
        ...node,
        id: fresh(node.id),
        panes: [pane(first), pane(second), ...rest.map(pane)],
        active: fresh(node.active),
      };
    }

    const [first, second, ...rest] = node.children;

    return {
      ...node,
      id: fresh(node.id),
      children: [child(first), child(second), ...rest.map(child)],
    };
  };
  const root = walk(layout.root);
  const [head, ...rest] = layout.focus.map(fresh);

  return { root, focus: [head, ...rest], zoom: layout.zoom === null ? null : fresh(layout.zoom) };
}

/** ⌘D splits the focused pane to the right and ⌘⇧D splits it down; Ctrl on Windows and Linux. */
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
