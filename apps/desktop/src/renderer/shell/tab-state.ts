import type { ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import type { IconName } from "@nyte-ai/ui/icon";
import { chatDisplayTitle, taskStateForChat } from "@nyte-ai/sdk/view";
import type { TaskState } from "@nyte-ai/sdk/view";
import type { ChatPaneContent, Desk, DeskLayout, DeskOp, DeskTab } from "../layout/desk.ts";
import {
  findGroup,
  firstPane,
  focusedPane,
  listGroups,
  listPanes,
  reduceLayout,
  visibleGroups,
} from "../layout/tree.ts";
import type {
  Edge,
  Layout,
  LayoutAction,
  LayoutNode,
  LayoutRules,
  PaneNode,
  SplitChild,
} from "../layout/tree.ts";

/** What a pane of a chat tab shows, as the desk keeps it: a chat, or a New Chat whose text stays on this device. */
export type ChatPane = ChatPaneContent;

/** A chat tab's layout as this window shows it: the desk's tree with this device's focus order. */
export type ChatLayout = Layout<ChatPane>;

/** What a tab shows: its chat panes, or the Customize page. */
export type TabView = { readonly kind: "chats"; readonly layout: ChatLayout } | CustomizePlace;

/** A place to open, and what the focused pane of a tab shows. */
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
  readonly view: TabView;
  readonly preview: boolean;
}

export interface ClosedTab {
  readonly tab: WindowTab;
  readonly index: number;
}

/**
 * What this device keeps of a window's tabs and never sends, as Rex keeps presentation per client:
 * which tab shows, the order they were visited, the closed tabs Reopen brings back, each tab's
 * focus order and the Customize page.
 */
export interface TabsPresentation {
  readonly activeTabId: string;
  readonly recent: readonly string[];
  readonly closed: readonly ClosedTab[];
  /** Each chat tab's panes by ID, most recently focused first. */
  readonly focus: ReadonlyMap<string, readonly string[]>;
  /** The Customize page, a tab of this device only, shown after the desk's tabs. */
  readonly customize: CustomizePlace | undefined;
}

/** A window's tabs at their source: the desk's, shared by every device, and this device's presentation. */
export interface TabsSource {
  readonly desk: Desk;
  readonly local: TabsPresentation;
}

/** What the window shows: the desk's tabs with this device's focus, then Customize. */
export interface WindowTabsState {
  readonly tabs: readonly WindowTab[];
  readonly activeTabId: string;
  readonly recent: readonly string[];
  readonly closed: readonly ClosedTab[];
}

/** An action's effect: the ops for the desk, in order, and this device's new presentation. */
export interface TabsChange {
  readonly ops: readonly DeskOp[];
  readonly local: TabsPresentation;
}

export type OpenTabIntent = "preview" | "permanent" | "background" | "here" | "next-to-parent";

/** A chat dropped on a pane: in its place at the centre, or beside it at an edge. */
export interface ChatDrop {
  readonly chatId: IdChat;
  readonly pane: string;
  readonly edge: Edge | "center";
}

export type TabAction =
  | { readonly kind: "open"; readonly place: TabPlace; readonly intent: OpenTabIntent }
  | { readonly kind: "new-tab" }
  | { readonly kind: "keep-tab"; readonly tabId: string }
  | { readonly kind: "close-tab"; readonly tabId: string }
  | { readonly kind: "close-others"; readonly tabId: string }
  | { readonly kind: "close-right"; readonly tabId: string }
  | { readonly kind: "move-tab"; readonly tabId: string; readonly index: number }
  | { readonly kind: "reopen-tab" }
  | { readonly kind: "activate-tab"; readonly tabId: string }
  | { readonly kind: "activate-index"; readonly index: number }
  | { readonly kind: "cycle-tab"; readonly step: 1 | -1 }
  | { readonly kind: "close-chats"; readonly chatIds: ReadonlySet<IdChat> }
  | { readonly kind: "split"; readonly edge: Edge; readonly pane?: string }
  | { readonly kind: "close-pane"; readonly tabId: string; readonly pane: string }
  | { readonly kind: "detach-pane"; readonly tabId: string; readonly pane: string }
  | { readonly kind: "pane"; readonly tabId: string; readonly action: LayoutAction<ChatPane> }
  | ({ readonly kind: "drop-chat" } & ChatDrop);

export interface TabItemView {
  readonly id: string;
  readonly title: string;
  readonly chatId: IdChat | undefined;
  readonly icon: IconName;
  readonly preview: boolean;
  /** How many chat panes the tab shows side by side. */
  readonly panes: number;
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
  readonly closeOthers: boolean;
  readonly closeRight: boolean;
}

/** The most chat panes one tab shows: past six a chat has too little room to read. */
export const MAX_CHAT_PANES = 6;

/** The narrowest a chat pane gets before the layout shares a shortage. */
export const CHAT_PANE_MIN_WIDTH = 320;

/** The ID of the Customize tab, which lives on this device beside the desk's tabs. */
export const CUSTOMIZE_TAB_ID = "customize";

export const EMPTY_PRESENTATION: TabsPresentation = {
  activeTabId: "",
  recent: [],
  closed: [],
  focus: new Map(),
  customize: undefined,
};

const RUNNING: ReadonlySet<TaskState> = new Set(["working", "retrying", "waiting"]);

export function tabMenu(tab: TabItemView, tabs: readonly TabItemView[]): TabMenu {
  const index = tabs.findIndex((candidate) => candidate.id === tab.id);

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
    closable: tabs.length > 1,
    closeOthers: tabs.length > 1,
    closeRight: index >= 0 && index < tabs.length - 1,
  };
}

/**
 * What the menu on a chat pane's title offers: the chat's own actions, and Keep Open while its tab
 * is a preview. Closing stays with the tab in the strip.
 */
export function paneMenu(
  row: ChatsRow | undefined,
  preview: boolean,
  blockedChatIds?: ReadonlySet<IdChat>,
): TabMenu {
  return {
    keepOpen: preview,
    ...(row === undefined
      ? {}
      : {
          chat: {
            id: row.id,
            pinned: row.pinned === true,
            pinnable: row.parent === undefined,
            forkable: !RUNNING.has(taskStateForChat(row, blockedChatIds)),
            folder: row.folder,
          },
        }),
    closable: false,
    closeOthers: false,
    closeRight: false,
  };
}

/** A New Chat pane holding a typed draft, by its draft ID: it stays open, and Reopen brings it back. */
export type DraftedTab = (draft: string) => boolean;

const PLACE_ICONS = {
  blank: "new-chat",
  chat: "new-chat",
  customize: "customize",
} satisfies Record<TabPlace["kind"], IconName>;

/**
 * The one rule for chat panes, the desk's: no stacks, and at most six groups in a tab once the
 * pane is placed. A pane already alone in its group adds none when it moves.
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

const LOCAL_RULES = chatRules(() => "pending");

function withFocus<C>(layout: DeskLayout<C>, focus: readonly string[] = []): Layout<C> {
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

const chatTabs = new WeakMap<
  DeskTab,
  { readonly focus: readonly string[] | undefined; readonly tab: WindowTab }
>();

const customizeTabs = new WeakMap<CustomizePlace, WindowTab>();

function chatTab(tab: DeskTab, focus: readonly string[] | undefined): WindowTab {
  const known = chatTabs.get(tab);

  if (known?.focus === focus && known !== undefined) return known.tab;
  const shown: WindowTab = {
    id: tab.id,
    preview: tab.preview,
    view: { kind: "chats", layout: withFocus(tab.layout, focus) },
  };

  chatTabs.set(tab, { focus, tab: shown });

  return shown;
}

function customizeTab(place: CustomizePlace): WindowTab {
  const known = customizeTabs.get(place);

  if (known !== undefined) return known;
  const shown: WindowTab = { id: CUSTOMIZE_TAB_ID, preview: false, view: place };

  customizeTabs.set(place, shown);

  return shown;
}

/**
 * The tabs a window shows from its desk and this device's presentation. Each layout's focus is the
 * panes this device focused, most recent first, then the rest in tree order; its head is always a
 * pane that shows, so a pane another device closed, folded or zoomed away hands the focus to the
 * one focused before it.
 */
export function windowTabs(source: TabsSource): WindowTabsState {
  const { desk, local } = source;
  const tabs = [
    ...desk.tabs.map((tab) => chatTab(tab, local.focus.get(tab.id))),
    ...(local.customize === undefined ? [] : [customizeTab(local.customize)]),
  ];
  const open = new Set(tabs.map((tab) => tab.id));
  const activeTabId = open.has(local.activeTabId) ? local.activeTabId : (tabs[0]?.id ?? "");

  return {
    tabs,
    activeTabId,
    recent: local.recent.filter((id) => id !== activeTabId && open.has(id)),
    closed: local.closed,
  };
}

/** What the focused pane of a tab shows, or the Customize page. */
export function tabPlace(tab: WindowTab): TabPlace {
  if (tab.view.kind === "customize") return tab.view;
  const content = focusedPane(tab.view.layout).content;

  return content.kind === "chat"
    ? { kind: "chat", chatId: content.chat }
    : { kind: "blank", startedAt: content.started_at ?? 0 };
}

/** The focused chat pane of a tab, or undefined on Customize. */
export function tabFocus(tab: WindowTab): PaneNode<ChatPane> | undefined {
  return tab.view.kind === "chats" ? focusedPane(tab.view.layout) : undefined;
}

export function tabPanes(tab: WindowTab): readonly PaneNode<ChatPane>[] {
  return tab.view.kind === "chats" ? listPanes(tab.view.layout.root) : [];
}

/** A tab's panes are one New Chat with nothing typed, which the next open takes and Reopen skips. */
export function untouchedPanes(panes: readonly PaneNode<ChatPane>[], drafted: DraftedTab): boolean {
  const [only, ...rest] = panes;

  return rest.length === 0 && only?.content.kind === "draft" && !drafted(only.content.draft);
}

/** Every New Chat pane of the window and the tab it sits in. */
export function listDraftPanes(state: Pick<WindowTabsState, "tabs">): readonly {
  readonly tabId: string;
  readonly pane: string;
  readonly draft: string;
  readonly startedAt: number;
}[] {
  return state.tabs.flatMap((tab) =>
    tabPanes(tab).flatMap((pane) =>
      pane.content.kind === "draft"
        ? [
            {
              tabId: tab.id,
              pane: pane.id,
              draft: pane.content.draft,
              startedAt: pane.content.started_at ?? 0,
            },
          ]
        : [],
    ),
  );
}

export function findChatPane(
  state: Pick<WindowTabsState, "tabs">,
  chatId: IdChat,
): { readonly tab: WindowTab; readonly pane: string } | undefined {
  for (const tab of state.tabs) {
    const pane = tabPanes(tab).find(
      (candidate) => candidate.content.kind === "chat" && candidate.content.chat === chatId,
    );

    if (pane !== undefined) return { tab, pane: pane.id };
  }

  return undefined;
}

export function activeWindowTab(state: WindowTabsState): WindowTab | undefined {
  return state.tabs.find((candidate) => candidate.id === state.activeTabId) ?? state.tabs[0];
}

/** The chats open anywhere on a desk: each shows once. */
export function openDeskChats(desk: Pick<Desk, "tabs">): ReadonlySet<IdChat> {
  return new Set(
    desk.tabs.flatMap((tab) =>
      listPanes(tab.layout.root).flatMap((pane) =>
        pane.content.kind === "chat" ? [pane.content.chat] : [],
      ),
    ),
  );
}

/** A layout without the panes of the given chats, or undefined when none would be left. */
export function withoutChats(
  layout: ChatLayout,
  chats: ReadonlySet<IdChat>,
): ChatLayout | undefined {
  const panes = listPanes(layout.root);
  const gone = panes.filter((pane) => pane.content.kind === "chat" && chats.has(pane.content.chat));

  if (gone.length === panes.length) return undefined;

  return gone.reduce(
    (current, pane) => reduceLayout(current, { kind: "close", pane: pane.id }, LOCAL_RULES),
    layout,
  );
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
): Extract<TabAction, { readonly kind: "activate-index" | "cycle-tab" | "split" }> | undefined {
  if (event.defaultPrevented || event.isComposing) return undefined;
  const primary = mac ? event.metaKey : event.ctrlKey;
  const digit = /^Digit([1-9])$/.exec(event.code)?.[1];

  if (digit !== undefined && primary && !event.altKey && !event.shiftKey) {
    return { kind: "activate-index", index: Number(digit) - 1 };
  }

  if (event.code === "KeyD" && primary && !event.altKey) {
    return { kind: "split", edge: event.shiftKey ? "bottom" : "end" };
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
    const place = tabPlace(tab);
    const chatId = place.kind === "chat" ? place.chatId : undefined;
    const row = chatId === undefined ? undefined : byId.get(chatId);
    const panes = tabPanes(tab).length;

    return {
      id: tab.id,
      title:
        place.kind === "customize"
          ? "Customize"
          : row === undefined
            ? "New Chat"
            : chatDisplayTitle(row),
      chatId,
      icon: panes > 1 ? "split-right" : PLACE_ICONS[place.kind],
      preview: tab.preview,
      panes,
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
