import type { IdChat } from "@nyte-ai/sdk/server";
import type { Desk, DeskTab } from "../layout/desk.ts";
import type { LayoutNode, PaneSize, SplitChild } from "../layout/tree.ts";
import type { DeskStore } from "./desk-store.ts";
import { importStrip } from "./stored-tabs.ts";
import type { StoredStrip } from "./stored-tabs.ts";
import { CUSTOMIZE_TAB_ID, EMPTY_PRESENTATION, windowTabs } from "./tab-state.ts";
import { reduceTabs, showNext } from "./tab-ops.ts";
import type {
  ChatPane,
  DraftedTab,
  TabAction,
  TabsPresentation,
  WindowTabsState,
} from "./tab-state.ts";

/** The desk a native window shows. */
export interface WindowDesk {
  readonly id: string;
  readonly label: string;
}

/** The desk every Mac's main window opens, so they all show the same tabs. */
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

export type WindowTabsSnapshot =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly tabs: WindowTabsState };

export interface WindowTabsStore {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getSnapshot: () => WindowTabsSnapshot;
  /** Runs an action once the desk is ready; before that there are no tabs to act on. */
  readonly dispatch: (action: TabAction | ((state: WindowTabsState) => TabAction)) => void;
}

export interface WindowTabsOptions {
  /** Opens the window's desk when the first listener comes; it closes with the last. */
  readonly openDesk: () => DeskStore;
  /** Runs beside the open desk, as the workbench keeps its benches there; returns its cleanup. */
  readonly connect?: (desk: DeskStore) => () => void;
  readonly createId: () => string;
  readonly drafted?: DraftedTab;
  /** The strip the window kept before desks, brought to the desk once and then let go. */
  readonly imported?: { readonly strip: StoredStrip; readonly forget: () => void };
  /** A chat to show once the desk is ready, as a window opened for one does. */
  readonly opening?: IdChat;
  readonly onChange?: (state: WindowTabsState) => void;
}

const LOADING: WindowTabsSnapshot = { status: "loading" };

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

function keepActive(
  local: TabsPresentation,
  previous: WindowTabsState | undefined,
  desk: Desk,
): TabsPresentation {
  const open = new Set([
    ...desk.tabs.map((tab) => tab.id),
    ...(local.customize === undefined ? [] : [CUSTOMIZE_TAB_ID]),
  ]);

  return previous === undefined || open.has(local.activeTabId)
    ? local
    : showNext(local, previous.tabs, open);
}

/**
 * A window's tabs, Rex-style: the arrangement lives on the server desk, shared by every device, and
 * this device keeps which tab shows, the focus in each, Reopen and Customize. Until the desk's
 * first snapshot the window shows no tabs at all.
 */
export function createWindowTabs(options: WindowTabsOptions): WindowTabsStore {
  const listeners = new Set<() => void>();
  let desk: DeskStore | undefined;
  let stop: (() => void) | undefined;
  let local = EMPTY_PRESENTATION;
  let imported = options.imported;
  let snapshot = LOADING;
  let derivedFrom: Desk | undefined;
  let derivedLocal = local;
  let shared: Desk | undefined;
  let refilled: string | undefined;
  let opening = options.opening;

  const derive = (): WindowTabsSnapshot => {
    const current = desk?.getSnapshot();

    if (current?.status !== "ready") return LOADING;

    if (snapshot.status === "ready" && current.desk === derivedFrom && local === derivedLocal) {
      return snapshot;
    }

    const next = shareDesk(shared, current.desk);
    const kept = keepActive(local, snapshot.status === "ready" ? snapshot.tabs : undefined, next);
    const tabs = windowTabs({ desk: next, local: kept });

    local =
      tabs.activeTabId === kept.activeTabId ? kept : { ...kept, activeTabId: tabs.activeTabId };
    derivedFrom = current.desk;
    derivedLocal = local;
    shared = next;

    return { status: "ready", tabs };
  };

  const publish = (): void => {
    const next = derive();

    if (next === snapshot) return;
    snapshot = next;

    if (next.status === "ready") options.onChange?.(next.tabs);

    for (const listener of listeners) listener();
  };

  const run = (action: TabAction | ((state: WindowTabsState) => TabAction)): void => {
    publish();

    if (desk === undefined || snapshot.status !== "ready" || shared === undefined) return;
    const change = reduceTabs(
      { desk: shared, local },
      typeof action === "function" ? action(snapshot.tabs) : action,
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
        const change = importStrip(
          strip.strip,
          current.desk,
          options.createId,
          options.drafted ?? (() => false),
        );

        local = change.local;

        if (change.ops.length > 0) desk.change(change.ops);
        strip.forget();
      } else if (current.desk.tabs.length === 0 && current.pending === 0) {
        const key = `${current.desk.id}-${String(current.desk.revision)}`;

        if (refilled !== key) {
          refilled = key;
          desk.change([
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
          ]);
        }
      }
    }

    publish();

    if (opening !== undefined && snapshot.status === "ready" && snapshot.tabs.tabs.length > 0) {
      const chatId = opening;

      opening = undefined;
      run({ kind: "open", place: { kind: "chat", chatId }, intent: "permanent" });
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
  };
}
