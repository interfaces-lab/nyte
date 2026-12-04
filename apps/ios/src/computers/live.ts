import { useSyncExternalStore } from "react";
import { asId } from "@nyte-ai/schema";
import type { HeadName, SdkError, SessionId, SessionInfo } from "@nyte-ai/sdk";
import type {
  Chat,
  ChatSnapshot as SdkChatSnapshot,
  ClientsStore,
  Freshness,
  HeadView,
  HostClient,
  LinkState,
  OpenWireSocket,
  SessionsWindow,
} from "@nyte-ai/sdk/client";

export interface ChatSnapshot {
  readonly view: HeadView;
  readonly freshness: Freshness;
  readonly stopping: SdkChatSnapshot["stopping"];
}

export type ChatRead = ChatSnapshot | { readonly error: SdkError };

/** The clients connected to a host, such as the desktop apps that can open things. */
export type HostClients = ReturnType<ClientsStore["snapshot"]>;

export interface ListSnapshot {
  readonly sessions: readonly SessionInfo[] | undefined;
  readonly freshness: Freshness;
}

interface Shared<T> {
  readonly subscribe: (listener: () => void) => () => void;
  readonly snapshot: () => T | undefined;
}

interface Opened<T> {
  read(previous: T | undefined): T | undefined;
  close(): void;
}

const MAIN = asId<"head">("main");

const TAIL = 200;

const NONE: Shared<ChatRead> = { subscribe: () => () => undefined, snapshot: () => undefined };

const links = new WeakMap<
  HostClient,
  { readonly subscribe: (listener: () => void) => () => void; readonly snapshot: () => LinkState }
>();

const chats = new WeakMap<HostClient, Map<string, Shared<ChatRead>>>();

const opened = new WeakMap<HostClient, Map<string, Chat>>();

const lists = new WeakMap<HostClient, Map<string, Shared<ListSnapshot>>>();

const clientLists = new WeakMap<HostClient, Map<string, Shared<HostClients>>>();

export const nativeSocket: OpenWireSocket = (url, protocol) =>
  protocol === undefined ? new WebSocket(url) : new WebSocket(url, protocol);

export function useLink(client: HostClient): LinkState {
  const known = links.get(client);

  const link = known ?? {
    subscribe: (listener: () => void) => client.link.subscribe(listener),
    snapshot: () => client.link.snapshot(),
  };

  links.set(client, link);

  return useSyncExternalStore(link.subscribe, link.snapshot);
}

export function useChat(
  client: HostClient,
  session: SessionId | undefined,
  head: HeadName | undefined,
): ChatSnapshot | undefined {
  const read = useChatRead(client, session, head);

  return read !== undefined && "view" in read ? read : undefined;
}

export function useChatRead(
  client: HostClient,
  session: SessionId | undefined,
  head: HeadName | undefined,
): ChatRead | undefined {
  const chat = session === undefined ? NONE : sharedChat(client, session, head ?? MAIN);

  return useSyncExternalStore(chat.subscribe, chat.snapshot);
}

export function chatFor(client: HostClient, session: SessionId, head: HeadName): Chat {
  const byKey = opened.get(client) ?? new Map<string, Chat>();
  opened.set(client, byKey);
  const key = JSON.stringify([session, head]);
  const known = byKey.get(key);

  if (known !== undefined) return known;
  const chat = client.chat(session, { head, tail: TAIL });
  byKey.set(key, chat);

  return chat;
}

function sharedChat(client: HostClient, session: SessionId, name: HeadName): Shared<ChatRead> {
  return sharedStore(chats, client, JSON.stringify([session, name]), (changed) => {
    const chat = chatFor(client, session, name);

    return {
      read(previous) {
        const snapshot = chat.snapshot();
        const view = snapshot.view;
        const freshness = snapshot.freshness;
        const stopping = snapshot.stopping;

        if (view !== null) {
          return previous !== undefined &&
            "view" in previous &&
            previous.view === view &&
            previous.freshness === freshness &&
            previous.stopping === stopping
            ? previous
            : { view, freshness, stopping };
        }
        const error = freshness.kind === "stale" ? freshness.error : null;

        if (error === null) return undefined;

        return previous !== undefined && "error" in previous && previous.error === error
          ? previous
          : { error };
      },
      close: chat.subscribe(changed),
    };
  });
}

export function useSessions(client: HostClient, window: SessionsWindow): ListSnapshot | undefined {
  const list = sharedStore(lists, client, JSON.stringify(window), (changed) => {
    const store = client.sessions.open(window);
    const stop = store.subscribe(changed);

    return {
      read(previous) {
        const snapshot = store.snapshot();
        const freshness = store.freshness();

        const sessions = snapshot?.ids.flatMap((id) => {
          const info = snapshot.rows.get(id);

          return info === undefined ? [] : [info];
        });

        return previous !== undefined &&
          previous.freshness === freshness &&
          (previous.sessions === sessions ||
            (previous.sessions !== undefined &&
              sessions !== undefined &&
              previous.sessions.length === sessions.length &&
              previous.sessions.every((info, index) => info === sessions[index])))
          ? previous
          : { sessions, freshness };
      },
      close() {
        stop();
        store.close();
      },
    };
  });

  return useSyncExternalStore(list.subscribe, list.snapshot);
}

export function useClients(client: HostClient): HostClients | undefined {
  const clients = sharedStore(clientLists, client, "clients", (changed) => {
    const store = client.clients.open();
    const stop = store.subscribe(changed);

    return {
      read: () => store.snapshot(),
      close() {
        stop();
        store.close();
      },
    };
  });

  return useSyncExternalStore(clients.subscribe, clients.snapshot);
}

function sharedStore<T>(
  stores: WeakMap<HostClient, Map<string, Shared<T>>>,
  client: HostClient,
  key: string,
  open: (changed: () => void) => Opened<T>,
): Shared<T> {
  const byKey = stores.get(client) ?? new Map<string, Shared<T>>();
  stores.set(client, byKey);
  const known = byKey.get(key);

  if (known !== undefined) return known;
  const listeners = new Set<() => void>();
  let opened: Opened<T> | null = null;
  let value: T | undefined;

  const changed = (): void => {
    const next = opened?.read(value);

    if (next === value) return;
    value = next;

    for (const listener of listeners) listener();
  };

  const shared: Shared<T> = {
    subscribe(listener) {
      listeners.add(listener);

      if (opened === null) {
        opened = open(changed);
        changed();
      }

      return () => {
        if (!listeners.delete(listener) || listeners.size > 0) return;
        opened?.close();
        opened = null;
        value = undefined;
        byKey.delete(key);
      };
    },
    snapshot: () => value,
  };

  byKey.set(key, shared);

  return shared;
}
