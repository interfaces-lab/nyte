import { decodeOutput, SdkError } from "@nyte-ai/schema";
import type { HostViewWire, Json } from "@nyte-ai/schema";
import { dev } from "@nyte-ai/core/client";
import type { ConnectOptions, Connection } from "@nyte-ai/core";
import { createClient } from "./client.ts";
import type { LinkCell } from "../live/link.ts";
import type { JournalLoop } from "../send/journal.ts";
import type { JournalStorage } from "../send/stored.ts";
import { createTransport } from "../wire/transport.ts";
import type { Transport } from "../wire/transport.ts";
import type { OpenWireSocket } from "../wire/control.ts";

export interface DialOptions extends ConnectOptions {
  readonly link?: LinkCell;
  readonly socket?: OpenWireSocket;
  readonly journal?: JournalStorage;
}

export interface Dialed {
  readonly connection: Connection;
  readonly journal: JournalLoop;
}

export async function connect(options: ConnectOptions): Promise<Connection> {
  return (await dial(options)).connection;
}

export async function dial(options: DialOptions): Promise<Dialed> {
  const transport = createTransport({ url: options.url, socket: options.socket });

  try {
    const { view: first, frames } = await firstView(transport);
    dev("sdk", "connected", { hostId: first.id });

    const client = createClient(transport, {
      hostId: first.id,
      hostFrames: frames,
      link: options.link,
      journal: options.journal,
    });

    return { ...client, connection: { ...client.connection, principal: first.principal } };
  } catch (error) {
    transport.close();

    throw error;
  }
}

async function firstView(
  transport: Transport,
): Promise<{ readonly view: HostViewWire; readonly frames: AsyncIterator<Json> }> {
  const frames = transport.frames("connection.watch", {})[Symbol.asyncIterator]();

  try {
    const next = await frames.next();

    if (next.done === true) {
      throw new SdkError(
        "unavailable",
        "The server closed the connection before the kernel answered.",
      );
    }

    return {
      view: decodeOutput("connection.watch", next.value),
      frames: replayFirst(next.value, frames),
    };
  } catch (error) {
    await frames.return?.();

    throw error;
  }
}

function replayFirst(first: Json, rest: AsyncIterator<Json>): AsyncIterator<Json> {
  let replayed = false;

  return {
    async next() {
      if (replayed) return rest.next();
      replayed = true;

      return { done: false, value: first };
    },
    async return() {
      await rest.return?.();

      return { done: true, value: undefined };
    },
  };
}
