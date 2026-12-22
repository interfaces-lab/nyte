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

export interface Rig {
  readonly server: Server;
  readonly test: TestServer;
  readonly providers: Providers;
  readonly signal: AbortSignal;
  readonly log: string[];
  published(ready: (providers: readonly ModelsProvider[]) => boolean): Promise<ModelsProvider[]>;
  newChat(
    options?: Omit<Params<"chats.create">, "id">,
  ): Promise<{ readonly chat: IdChat; readonly events: Events }>;
  ask(
    chat: IdChat,
    events: Events,
    text: string,
  ): Promise<{ readonly landed: string[]; readonly run: ChatsRunView }>;
  stop(): Promise<void>;
}

export async function startRig(
  engines: (link: Link) => readonly ProviderEngine[],
  running?: TestServer,
): Promise<Rig> {
  const test = running ?? (await startServer());
  const stopping = new AbortController();
  const link = createLink();
  const log: string[] = [];
  const served = engines(link);
  const providers = createProviders({ engines: served, log: (line) => log.push(line) });

  for (const engine of served) {
    void providers.look(engine, stopping.signal).catch((error: unknown) => {
      log.push(`refresh failed: ${error instanceof Error ? error.message : String(error)}`);
    });
  }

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
