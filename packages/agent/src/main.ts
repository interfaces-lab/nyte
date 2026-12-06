import process from "node:process";
import { createModels } from "@nyte-ai/ai";
import { serveAccounts } from "./accounts.ts";
import { createLink } from "./link.ts";
import { runManager } from "./manager.ts";
import { modelEngine } from "./model-engine.ts";
import { SCRIPTED_PROVIDER, scriptedEngine } from "./scripted.ts";
import { serverCredentialStore, serverModelsStore } from "./stores.ts";
import { VERSION } from "./version.ts";

const SCRIPTED_WORD_DELAY_MS = 30;

async function main(): Promise<void> {
  const socket = process.argv[2];

  if (socket === undefined) {
    throw new Error("Give the server's engine socket: node main.ts $NYTE_HOME/server/engine.sock");
  }

  const stopping = new AbortController();

  process.once("SIGINT", () => stopping.abort());
  process.once("SIGTERM", () => stopping.abort());

  const link = createLink();

  const models = createModels({
    credentials: serverCredentialStore(link),
    modelsStore: serverModelsStore(link),
  });

  models.addProvider(SCRIPTED_PROVIDER);

  const publishers = new Set<() => void>();
  let catalog: Promise<unknown> | undefined;

  const loadCatalog = (): Promise<unknown> => {
    catalog ??= models.refresh({ signal: stopping.signal }).then((refreshed) => {
      if (refreshed.error !== undefined) {
        console.error(`couldn't download the model catalog: ${refreshed.error.message}`);
      }
    });

    return catalog;
  };

  void loadCatalog();

  await runManager({
    socket,
    engines: [
      scriptedEngine({ wordDelayMs: SCRIPTED_WORD_DELAY_MS }),
      modelEngine({
        models,
        ready: loadCatalog,
        onRunEnd() {
          for (const publish of publishers) publish();
        },
      }),
    ],
    version: VERSION,
    signal: stopping.signal,
    link,
    async serve(server, signal) {
      await loadCatalog();
      await serveAccounts(server, models, signal, (publish) => {
        publishers.add(publish);

        return () => publishers.delete(publish);
      });
    },
  });
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
