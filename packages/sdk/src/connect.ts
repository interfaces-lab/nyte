import { asId, SdkError } from "@nyte-ai/schema";
import type {
  ActionDeclaration,
  CallName,
  ClientInfo,
  Disposer,
  HeadName,
  HostId,
  OperationInput,
  OperationOutput,
  PartId,
  SessionId,
} from "@nyte-ai/schema";
import type { Clients, Connection, Sessions } from "@nyte-ai/core";
import { createClient } from "./connection/client.ts";
import type { Client } from "./connection/client.ts";
import { dial } from "./connection/connect.ts";
import { openChat } from "./live/chat.ts";
import type { Chat, ChatOptions } from "./live/chat.ts";
import type { ClientsStore } from "./live/clients.ts";
import type { HeadStore } from "./live/head.ts";
import { openLink } from "./live/host-connection.ts";
import type { ActionHandler, TextUpdate } from "./live/host-connection.ts";
import { linkCell } from "./live/link.ts";
import type { LinkCell, LinkState } from "./live/link.ts";
import type { PartStore } from "./live/part.ts";
import type { RefusedSends } from "./send/journal.ts";
import type { JournalStorage } from "./send/stored.ts";
import type { SessionsStore, SessionsWindow } from "./live/sessions.ts";
import type { ServerTailscale } from "./live/tailscale.ts";
import { retryDelay } from "./live/store.ts";
import type { Live } from "./live/store.ts";
import { linkLost } from "./wire/errors.ts";
import type { OpenWireSocket } from "./wire/control.ts";
import { createTransport } from "./wire/transport.ts";

export interface ClientConnectOptions {
  readonly url: string;
  readonly client: Omit<ClientInfo, "actions">;
  readonly transport?: {
    readonly socket?: OpenWireSocket;
  };
  /** Dial again on the retry curve until the host answers or this aborts, for a client that lives as long as its host may be away. Without it, a host that doesn't answer rejects. */
  readonly wait?: AbortSignal;
  readonly away?: (state: Extract<LinkState, { readonly kind: "away" }>) => void;
  /** Where sends and chat starts wait until the host has them, in memory when absent. Storage that outlives the process keeps an unsent message across a quit, and the next connection to the same host sends it under its first id. */
  readonly journal?: JournalStorage;
}

export interface KnownHostOptions extends Omit<ClientConnectOptions, "wait" | "away"> {
  /** The `hostId` an earlier connection to `url` learned. */
  readonly host: HostId;
}

/** A client of a known host, which can't name its `principal` before the host has answered. */
export type HostClient = Omit<ClientConnection, "principal">;

export interface ClientConnection extends Connection {
  readonly sessions: Sessions & {
    /** The sessions in `window`, kept current: the newest roots by default, `pinned`, a parent's children, or the roots whose name holds `query`. Close it when done. */
    open(window?: SessionsWindow): SessionsStore;
  };
  readonly link: Live<LinkState>;
  retry(): void;
  /** The chat of `session`'s `options.head` (main by default): its view, kept current, and the actions a chat screen takes. Each call returns its own chat. */
  chat(session: SessionId, options?: ChatOptions): Chat;
  head(session: SessionId, head: HeadName, options: { readonly tail: number }): HeadStore;
  part(session: SessionId, part: PartId): PartStore;
  text(listener: (update: TextUpdate) => void): Disposer;
  readonly clients: Clients & {
    /** The connected clients, kept current. Close it when done. */
    open(): ClientsStore;
  };
  call<N extends CallName>(name: N, input: OperationInput<N>): Promise<OperationOutput<N>>;
  offer(action: ActionDeclaration, handler: ActionHandler): Disposer;
  readonly refused: RefusedSends;
  readonly tailscale: ServerTailscale;
}

const MAIN = asId<"head">("main");

const TAIL = 200;

export async function connect(options: ClientConnectOptions): Promise<ClientConnection> {
  const cell = linkCell();

  const dialing = () =>
    dial({
      url: options.url,
      socket: options.transport?.socket,
      link: cell,
      journal: options.journal,
    });

  const dialed =
    options.wait === undefined
      ? await dialing()
      : await answered(dialing, options.wait, options.away ?? (() => undefined));

  return { ...linked(options, cell, dialed), principal: dialed.connection.principal };
}

/**
 * Returns a client of the host `options.host` names at once, without waiting for it, and dials in
 * the background. Requests and replayed sends wait until the host's welcome names that id. When
 * another host answers at `url`, `link` turns `refused` with reason `other-host`, its error a
 * `stale` `SdkError` whose `hostId` names the host that answered, and every request rejects with
 * that error.
 */
export function connectKnown(options: KnownHostOptions): HostClient {
  const cell = linkCell();

  const transport = createTransport({
    url: options.url,
    socket: options.transport?.socket,
    ready: proven(cell),
  });

  const client = createClient(transport, {
    hostId: options.host,
    link: cell,
    journal: options.journal,
  });

  const connection = linked(options, cell, client);
  connection.retry();

  return connection;
}

function linked(
  options: Pick<ClientConnectOptions, "url" | "client" | "transport">,
  cell: LinkCell,
  dialed: Client,
): HostClient {
  const http = dialed.connection;

  const link = openLink(options.url, {
    link: cell,
    host: http.hostId,
    client: options.client,
    socket: options.transport?.socket,
  });

  const close = async (): Promise<void> => {
    link.close();
    await http.close();
  };

  return {
    ...http,
    ...link,
    refused: dialed.journal.refused,
    sessions: { ...http.sessions, open: (window) => link.sessions(window) },
    clients: { ...http.clients, open: () => link.clients() },
    client: (id) => ({
      perform: (action, input, options) => link.perform(id, action, input, options),
    }),
    chat(session, chat) {
      const head = chat?.head ?? MAIN;
      const tail = chat?.tail ?? TAIL;

      return openChat({
        session: http.session(session),
        head,
        open: () => link.head(session, head, { tail }),
        text: (listener) => link.text(listener),
        link: link.link,
        journal: dialed.journal,
      });
    },
    close,
    [Symbol.asyncDispose]: close,
  };
}

function proven(link: LinkCell): (signal: AbortSignal | undefined) => Promise<void> {
  let opened = false;

  return (signal) =>
    new Promise((resolve, reject) => {
      const settled = (): boolean => {
        const state = link.snapshot();

        if (state.kind === "refused") reject(state.error);
        else if (state.kind === "closed") {
          reject(new SdkError("unavailable", "This connection is closed."));
        } else if (opened || state.kind === "open") {
          opened = true;
          resolve();
        } else if (signal?.aborted === true) reject(signal.reason);
        else return false;

        return true;
      };

      if (settled()) return;

      const check = (): void => {
        if (!settled()) return;
        stop();
        signal?.removeEventListener("abort", check);
      };

      const stop = link.subscribe(check);
      signal?.addEventListener("abort", check, { once: true });
    });
}

async function answered<T>(
  dialing: () => Promise<T>,
  signal: AbortSignal,
  away: NonNullable<ClientConnectOptions["away"]>,
): Promise<T> {
  const since = Date.now();

  for (let attempt = 0; ; attempt += 1) {
    signal.throwIfAborted();

    try {
      return await dialing();
    } catch (error) {
      if (!linkLost(error)) throw error;
      const delay = retryDelay(attempt);
      away({ kind: "away", since, retryAt: Date.now() + delay, reason: "lost" });
      await sleep(delay, signal);
    }
  }
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };

    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });
}
