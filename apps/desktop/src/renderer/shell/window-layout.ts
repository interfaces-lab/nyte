import { OPENING_PARAM } from "../../shared/hosts-contract.ts";
import type { IdChat } from "@nyte-ai/sdk/server";
import type { Desk, DeskOp, DeskTab } from "../layout/desk.ts";
import { sameSize } from "../layout/tree.ts";
import type { LayoutNode, SplitChild } from "../layout/tree.ts";
import type { DeskStore } from "../layout/desk-store.ts";
import { EMPTY_PRESENTATION, windowLayout } from "./chat-layout.ts";
import { reduceChatLayout } from "./chat-layout-ops.ts";
import type {
  ChatLayoutAction,
  ChatPane,
  DraftedPane,
  LayoutPresentation,
  WindowLayout,
} from "./chat-layout.ts";

export interface WindowDesk {
  readonly id: string;
  readonly label: string;
}

export const MAIN_DESK: WindowDesk = { id: "desk_main", label: "Main" };

const WINDOW_DESK_KEY = "nyte.desktop.window:desk";

const HELD_KEY = "nyte.desktop.window:main";

const MAIN_LOCK = "nyte.desktop.main-desk";

const RELOAD_WAIT_MS = 1000;

export interface DeskLocks {
  request(
    name: string,
    options: LockOptions,
    hold: (lock: Lock | null) => Promise<void>,
  ): Promise<unknown>;
}

export async function claimMainDesk(
  locks: DeskLocks | undefined,
  session: Pick<Storage, "getItem" | "setItem" | "removeItem">,
): Promise<boolean> {
  const held = session.getItem(HELD_KEY) === "1";

  if (!held && session.getItem(WINDOW_DESK_KEY) !== null) return false;

  if (locks === undefined) return true;

  return new Promise((resolve) => {
    const holdWhileOpen = async (lock: Lock | null): Promise<void> => {
      if (lock !== null) session.setItem(HELD_KEY, "1");
      resolve(lock !== null);
      if (lock === null) return;
      await new Promise(() => undefined);
    };

    locks
      .request(
        MAIN_LOCK,
        held ? { signal: AbortSignal.timeout(RELOAD_WAIT_MS) } : { ifAvailable: true },
        holdWhileOpen,
      )
      .catch(() => {
        session.removeItem(HELD_KEY);
        resolve(false);
      });
  });
}

export function windowDesk(
  main: boolean,
  area: Pick<Storage, "getItem" | "setItem">,
  createId: () => string,
): WindowDesk {
  if (main) return MAIN_DESK;
  const id = area.getItem(WINDOW_DESK_KEY) ?? `desk_${createId()}`;

  area.setItem(WINDOW_DESK_KEY, id);

  return { id, label: "Window" };
}

export function windowUrl(href: string, chat: IdChat | undefined): string {
  const url = new URL(href);

  url.hash = "";
  url.searchParams.delete(OPENING_PARAM);

  if (chat !== undefined) url.searchParams.set(OPENING_PARAM, chat);

  return url.toString();
}

export function takeOpeningChat(
  place: Pick<Location, "href">,
  history: Pick<History, "replaceState" | "state">,
): IdChat | undefined {
  const url = new URL(place.href);
  const chat = url.searchParams.get(OPENING_PARAM);

  if (chat === null) return undefined;
  url.searchParams.delete(OPENING_PARAM);
  history.replaceState(history.state, "", url.toString());

  return chat;
}

export type WindowLayoutSnapshot =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly shown: WindowLayout };

export interface WindowLayoutStore {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getSnapshot: () => WindowLayoutSnapshot;
  readonly dispatch: (
    action: ChatLayoutAction | ((shown: WindowLayout) => ChatLayoutAction | undefined),
  ) => void;
  readonly flushed: () => Promise<void>;
}

export interface WindowLayoutOptions {
  readonly openDesk: () => DeskStore;
  readonly connect?: (desk: DeskStore) => () => void;
  readonly createId: () => string;
  readonly drafted?: DraftedPane;
  readonly opening?: IdChat;
  readonly onChange?: (shown: WindowLayout) => void;
}

const LOADING: WindowLayoutSnapshot = { status: "loading" };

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
              content: { kind: "draft", draft: `draft-${key}`, started_at: Date.now() },
            },
          },
        },
      },
    ];
  }

  return desk.tabs.slice(1).map((tab): DeskOp => ({ kind: "tab.close", tab: tab.id }));
}

export function createWindowLayout(options: WindowLayoutOptions): WindowLayoutStore {
  const listeners = new Set<() => void>();
  let desk: DeskStore | undefined;
  let stop: (() => void) | undefined;
  let local: LayoutPresentation = EMPTY_PRESENTATION;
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
    const now = desk?.getSnapshot();

    if (now?.status === "ready" && now.pending === 0 && now.desk.tabs.length !== 1) {
      const key = `${now.desk.id}-${String(now.desk.revision)}`;

      if (settled !== key) {
        settled = key;
        desk?.change(oneTab(now.desk));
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
