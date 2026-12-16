import type { IdChat } from "@nyte-ai/sdk/server";
import type { Desk, DeskOp, DeskTab } from "../layout/desk.ts";
import type { LayoutNode, PaneSize, SplitChild } from "../layout/tree.ts";
import type { DeskStore } from "./desk-store.ts";
import { importStrip } from "./stored-tabs.ts";
import type { StoredStrip } from "./stored-tabs.ts";
import { EMPTY_PRESENTATION, windowLayout } from "./chat-layout.ts";
import { reduceChatLayout } from "./chat-layout-ops.ts";
import type {
  ChatLayoutAction,
  ChatPane,
  DraftedPane,
  LayoutPresentation,
  WindowLayout,
} from "./chat-layout.ts";

/** The desk a native window shows. */
export interface WindowDesk {
  readonly id: string;
  readonly label: string;
}

/** The desk every Mac's main window opens, so they all show the same chat layout. */
export const MAIN_DESK: WindowDesk = { id: "desk_main", label: "Main" };

const WINDOW_DESK_KEY = "nyte.desktop.window:desk";

const MAIN_LEASE_KEY = "nyte.desktop.main-desk";

const HELD_KEY = "nyte.desktop.window:main";

const LEASE_MS = 15_000;

const RENEW_MS = 5000;

type StorageArea = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/**
 * Whether this native window shows the shared desk: the first window to open does, and keeps it
 * across reloads while it renews a lease every few seconds; a window opened beside a live holder
 * gets a desk of its own. A window that stops renewing, closed or crashed, frees it.
 */
export function claimMainDesk(input: {
  readonly local: StorageArea | undefined;
  readonly session: StorageArea | undefined;
  readonly window: string;
  readonly now: number;
}): boolean {
  const { local, session } = input;

  if (local === undefined) return true;

  if (session?.getItem(HELD_KEY) !== "1") {
    const lease = readLease(local.getItem(MAIN_LEASE_KEY));

    if (lease !== undefined && lease.window !== input.window && input.now - lease.at < LEASE_MS) {
      return false;
    }
  }

  try {
    local.setItem(MAIN_LEASE_KEY, JSON.stringify({ window: input.window, at: input.now }));
    session?.setItem(HELD_KEY, "1");
  } catch {
    return true;
  }

  return true;
}

/** Renews the shared desk's lease while this window lives, and frees it as the window goes. */
export function keepMainDesk(local: StorageArea, window: string): () => void {
  const renew = (): void => {
    try {
      local.setItem(MAIN_LEASE_KEY, JSON.stringify({ window, at: Date.now() }));
    } catch {
      clearInterval(timer);
    }
  };

  const free = (): void => {
    if (readLease(local.getItem(MAIN_LEASE_KEY))?.window === window) {
      local.removeItem(MAIN_LEASE_KEY);
    }
  };

  const timer = setInterval(renew, RENEW_MS);

  globalThis.addEventListener("pagehide", free);

  return () => {
    clearInterval(timer);
    globalThis.removeEventListener("pagehide", free);
    free();
  };
}

function readLease(
  raw: string | null,
): { readonly window: string; readonly at: number } | undefined {
  if (raw === null) return undefined;

  try {
    const value: unknown = JSON.parse(raw);

    if (typeof value !== "object" || value === null) return undefined;
    const window = "window" in value ? value.window : undefined;
    const at = "at" in value ? value.at : undefined;

    return typeof window === "string" && typeof at === "number" ? { window, at } : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The main window's desk is the shared one; any other window gets a desk of its own, kept in the
 * window's session storage so a reload comes back to it.
 */
export function windowDesk(
  main: boolean,
  area: Pick<Storage, "getItem" | "setItem"> | undefined,
  createId: () => string,
): WindowDesk {
  if (main) return MAIN_DESK;
  const kept = area?.getItem(WINDOW_DESK_KEY) ?? null;

  if (kept !== null && kept.length > 0) return { id: kept, label: "Window" };
  const id = `desk_${createId()}`;

  try {
    area?.setItem(WINDOW_DESK_KEY, id);
  } catch {
    return { id, label: "Window" };
  }

  return { id, label: "Window" };
}

const OPENING_PARAM = "open-chat";

/** This window's address for a new window that opens `chat`, or New Chat without one. */
export function windowUrl(href: string, chat: IdChat | undefined): string {
  const url = new URL(href);

  url.hash = "";
  url.searchParams.delete(OPENING_PARAM);

  if (chat !== undefined) url.searchParams.set(OPENING_PARAM, chat);

  return url.toString();
}

/**
 * The chat this window was opened for, taken off its address so a reload doesn't open it again.
 */
export function takeOpeningChat(
  place: Pick<Location, "href">,
  history: Pick<History, "replaceState" | "state">,
): IdChat | undefined {
  const url = new URL(place.href);
  const chat = url.searchParams.get(OPENING_PARAM);

  if (chat === null) return undefined;
  url.searchParams.delete(OPENING_PARAM);
  history.replaceState(history.state, "", url.toString());

  return chat === "" ? undefined : chat;
}

export type WindowLayoutSnapshot =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly shown: WindowLayout };

export interface WindowLayoutStore {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getSnapshot: () => WindowLayoutSnapshot;
  /** Runs an action once the desk is ready; before that there are no panes to act on. */
  readonly dispatch: (
    action: ChatLayoutAction | ((shown: WindowLayout) => ChatLayoutAction | undefined),
  ) => void;
  /** Resolves once the server has answered every layout change dispatched so far. */
  readonly flushed: () => Promise<void>;
}

export interface WindowLayoutOptions {
  /** Opens the window's desk when the first listener comes; it closes with the last. */
  readonly openDesk: () => DeskStore;
  /** Runs beside the open desk, as the workbench keeps its benches there; returns its cleanup. */
  readonly connect?: (desk: DeskStore) => () => void;
  readonly createId: () => string;
  readonly drafted?: DraftedPane;
  /** The strip the window kept before desks, brought to the desk once and then let go. */
  readonly imported?: { readonly strip: StoredStrip; readonly forget: () => void };
  /** A chat to show once the desk is ready, as a window opened for one does. */
  readonly opening?: IdChat;
  readonly onChange?: (shown: WindowLayout) => void;
}

const LOADING: WindowLayoutSnapshot = { status: "loading" };

function sameSize(left: PaneSize, right: PaneSize): boolean {
  if (typeof left === "number" || typeof right === "number") return left === right;

  return left.px === right.px;
}

function sameContent(left: ChatPane, right: ChatPane): boolean {
  if (left.kind === "chat") return right.kind === "chat" && left.chat === right.chat;

  return (
    right.kind === "draft" && left.draft === right.draft && left.started_at === right.started_at
  );
}

function collectNodes(node: LayoutNode<ChatPane>, into: Map<string, LayoutNode<ChatPane>>): void {
  into.set(node.id, node);

  if (node.kind === "split") for (const child of node.children) collectNodes(child.node, into);
}

function shareNode(
  known: ReadonlyMap<string, LayoutNode<ChatPane>>,
  node: LayoutNode<ChatPane>,
): LayoutNode<ChatPane> {
  const before = known.get(node.id);

  if (node.kind === "pane") {
    return before?.kind === "pane" && sameContent(before.content, node.content) ? before : node;
  }

  if (node.kind === "stack") return node;
  const share = (child: SplitChild<ChatPane>): SplitChild<ChatPane> => {
    const shared = shareNode(known, child.node);

    return shared === child.node ? child : { ...child, node: shared };
  };
  const [first, second, ...rest] = node.children;
  const children: typeof node.children = [share(first), share(second), ...rest.map(share)];

  if (
    before?.kind === "split" &&
    before.direction === node.direction &&
    before.children.length === children.length &&
    children.every((child, index) => {
      const old = before.children[index];

      return (
        old !== undefined &&
        old.node === child.node &&
        old.collapsed === child.collapsed &&
        sameSize(old.size, child.size)
      );
    })
  ) {
    return before;
  }

  return children.every((child, index) => child === node.children[index])
    ? node
    : { ...node, children };
}

function shareDesk(previous: Desk | undefined, next: Desk): Desk {
  if (previous === undefined) return next;
  const tabs = new Map(previous.tabs.map((tab) => [tab.id, tab]));
  const nodes = new Map<string, LayoutNode<ChatPane>>();

  for (const tab of previous.tabs) collectNodes(tab.layout.root, nodes);
  const shared = next.tabs.map((tab): DeskTab => {
    const before = tabs.get(tab.id);
    const root = shareNode(nodes, tab.layout.root);

    if (
      before !== undefined &&
      before.preview === tab.preview &&
      before.layout.root === root &&
      before.layout.zoom === tab.layout.zoom
    ) {
      return before;
    }

    return root === tab.layout.root ? tab : { ...tab, layout: { ...tab.layout, root } };
  });
  const same =
    shared.length === previous.tabs.length &&
    shared.every((tab, index) => tab === previous.tabs[index]);

  return { ...next, tabs: same ? previous.tabs : shared };
}

function oneTab(desk: Desk): readonly DeskOp[] {
  const key = `${desk.id}-${String(desk.revision)}`;

  if (desk.tabs.length === 0) {
    return [
      {
        kind: "tab.open",
        new_tab: {
          id: `tab-${key}`,
          preview: false,
          layout: {
            root: {
              kind: "pane",
              id: `pane-${key}`,
              content: { kind: "draft", draft: `draft-${key}` },
            },
          },
        },
      },
    ];
  }

  return desk.tabs.slice(1).map((tab): DeskOp => ({ kind: "tab.close", tab: tab.id }));
}

/**
 * A window's one chat layout, Rex-style: the arrangement lives on the server desk, shared by every
 * device, and this device keeps the focus. The desk models a list of tabs; when it holds none the
 * window opens a New Chat, and when an older version left several, every tab but the first
 * closes, their chats staying in the sidebar and a New Chat's typed text in this device's drafts.
 * Until the desk's first snapshot the window shows no panes at all.
 */
export function createWindowLayout(options: WindowLayoutOptions): WindowLayoutStore {
  const listeners = new Set<() => void>();
  let desk: DeskStore | undefined;
  let stop: (() => void) | undefined;
  let local: LayoutPresentation = EMPTY_PRESENTATION;
  let imported = options.imported;
  let snapshot = LOADING;
  let derivedFrom: Desk | undefined;
  let derivedLocal = local;
  let shared: Desk | undefined;
  let settled: string | undefined;
  let opening = options.opening;

  const derive = (): WindowLayoutSnapshot => {
    const current = desk?.getSnapshot();

    if (current?.status !== "ready") return LOADING;

    if (snapshot.status === "ready" && current.desk === derivedFrom && local === derivedLocal) {
      return snapshot;
    }

    const next = shareDesk(shared, current.desk);
    const shown = windowLayout({ desk: next, local });

    derivedFrom = current.desk;
    derivedLocal = local;
    shared = next;

    return shown === undefined ? LOADING : { status: "ready", shown };
  };

  const publish = (): void => {
    const next = derive();

    if (next === snapshot) return;
    snapshot = next;

    if (next.status === "ready") options.onChange?.(next.shown);

    for (const listener of listeners) listener();
  };

  const run = (
    action: ChatLayoutAction | ((shown: WindowLayout) => ChatLayoutAction | undefined),
  ): void => {
    publish();

    if (desk === undefined || snapshot.status !== "ready" || shared === undefined) return;
    const chosen = typeof action === "function" ? action(snapshot.shown) : action;

    if (chosen === undefined) return;
    const change = reduceChatLayout(
      { desk: shared, local },
      chosen,
      options.createId,
      options.drafted,
    );

    local = change.local;

    if (change.ops.length > 0) desk.change(change.ops);
    publish();
  };

  const onDesk = (): void => {
    const current = desk?.getSnapshot();

    if (desk !== undefined && current?.status === "ready") {
      const strip = imported;

      if (strip !== undefined) {
        imported = undefined;
        const change = importStrip(strip.strip, current.desk, options.createId);

        local = change.local;

        if (change.ops.length > 0) desk.change(change.ops);
        strip.forget();
      }

      const now = desk.getSnapshot();

      if (now.status === "ready" && now.pending === 0 && now.desk.tabs.length !== 1) {
        const key = `${now.desk.id}-${String(now.desk.revision)}`;

        if (settled !== key) {
          settled = key;
          desk.change(oneTab(now.desk));
        }
      }
    }

    publish();

    if (opening !== undefined && snapshot.status === "ready") {
      const chatId = opening;

      opening = undefined;
      run({ kind: "open", place: { kind: "chat", chatId } });
    }
  };

  const start = (): void => {
    const opened = options.openDesk();
    const unsubscribe = opened.subscribe(onDesk);
    const disconnect = options.connect?.(opened);

    desk = opened;
    stop = () => {
      unsubscribe();
      disconnect?.();
      opened.close();

      if (desk === opened) desk = undefined;
    };
    onDesk();
  };

  return {
    subscribe: (listener) => {
      listeners.add(listener);

      if (desk === undefined) start();

      return () => {
        listeners.delete(listener);

        if (listeners.size > 0) return;
        stop?.();
        stop = undefined;
        publish();
      };
    },
    getSnapshot: () => snapshot,
    dispatch: run,
    flushed: () => desk?.flushed() ?? Promise.resolve(),
  };
}
