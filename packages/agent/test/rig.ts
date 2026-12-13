import type { ChatsRunView, IdChat, ModelsProvider, Params, Server } from "@nyte-ai/sdk/server";
import { startServer } from "@nyte-ai/sdk/server/testing";
import type { TestServer } from "@nyte-ai/sdk/server/testing";
import { createLink } from "../src/link.ts";
import type { Link } from "../src/link.ts";
import { runManager } from "../src/manager.ts";
import type { ProviderEngine } from "../src/providers/provider.ts";
import { createProviders } from "../src/providers/registry.ts";
import type { Providers } from "../src/providers/registry.ts";
import { VERSION } from "../src/version.ts";
import { followNewChat, sendTo, settle } from "./chats.ts";
import type { Events } from "./chats.ts";

export { SERVER_START_MS } from "@nyte-ai/sdk/server/testing";

/** A real server with a worker of the engines given, as `main.ts` wires them. */
export interface Rig {
  /** The owner's connection, which a client has. */
  readonly server: Server;
  readonly test: TestServer;
  readonly providers: Providers;
  readonly signal: AbortSignal;
  /** What the worker logged. */
  readonly log: string[];
  /** Resolves with the providers once `ready` says the published list is the one waited for. */
  published(ready: (providers: readonly ModelsProvider[]) => boolean): Promise<ModelsProvider[]>;
  newChat(
    options?: Omit<Params<"chats.create">, "id">,
  ): Promise<{ readonly chat: IdChat; readonly events: Events }>;
  /** Sends `text` and waits for the run it starts to end, then reads what the run wrote. */
  ask(
    chat: IdChat,
    events: Events,
    text: string,
  ): Promise<{ readonly landed: string[]; readonly run: ChatsRunView }>;
  stop(): Promise<void>;
}

/**
 * Starts a server on a home of its own and a manager on its engine socket, and has every engine
 * look once for what it has, as the worker does when it starts. `engines` gets the worker's link,
 * which an engine needs to keep its sessions and accounts in the server's store.
 */
export async function startRig(engines: (link: Link) => readonly ProviderEngine[]): Promise<Rig> {
  const test = await startServer();
  const stopping = new AbortController();
  const link = createLink();
  const log: string[] = [];
  const providers = createProviders({ engines: engines(link), log: (line) => log.push(line) });

  void providers.refresh(stopping.signal).catch((error: unknown) => {
    log.push(`refresh failed: ${error instanceof Error ? error.message : String(error)}`);
  });

  const managed = runManager({
    socket: test.engineSocket,
    engines: providers.engines,
    version: VERSION,
    signal: stopping.signal,
    link,
    services: { models: providers.service },
    serve: (server, signal) => providers.publish(server, signal),
    log: (line) => log.push(line),
  });

  return {
    server: test.server,
    test,
    providers,
    signal: stopping.signal,
    log,

    async published(ready) {
      for await (const view of test.server.watch("models.watch", {}, { signal: stopping.signal })) {
        if (view.connected && ready(view.providers)) return view.providers;
      }

      throw new Error("models.watch ended before the providers were published.");
    },

    newChat: (options = {}) => followNewChat(test.server, stopping.signal, options),

    async ask(chat, events, text) {
      await sendTo(test.server, chat, text);

      return settle(test.server, chat, events);
    },

    async stop() {
      stopping.abort();
      await managed.catch(() => undefined);
      await providers.close();
      await test.stop();
    },
  };
}
