import process from "node:process";
import { createModels } from "@nyte-ai/ai";
import { extensionHost } from "@nyte-ai/sdk/server";
import { accountsService, publishAccounts } from "./accounts.ts";
import { createAntigravityController } from "./acp/antigravity-auth.ts";
import { antigravityEngine } from "./acp/engine.ts";
import { browserExtension } from "./extensions/browser.ts";
import { canvasExtension } from "./extensions/canvas.ts";
import { codemodeExtension } from "./extensions/codemode.ts";
import type { Namespaces } from "./extensions/codemode.ts";
import { followMcp, mcpControl } from "./extensions/mcp.ts";
import { questionExtension } from "./extensions/question.ts";
import { secretsExtension } from "./extensions/secrets.ts";
import { webExtension } from "./extensions/web/index.ts";
import { createLink } from "./link.ts";
import { runManager } from "./manager.ts";
import { modelEngine } from "./model-engine.ts";
import { SCRIPTED_PROVIDER, scriptedEngine } from "./scripted.ts";
import { serverCredentialStore, serverModelsStore } from "./stores.ts";
import { VERSION } from "./version.ts";

const SCRIPTED_WORD_DELAY_MS = 30;

async function main(): Promise<void> {
  // WARNING: children that inherit ELECTRON_RUN_AS_NODE start any Electron app as Node.
  delete process.env["ELECTRON_RUN_AS_NODE"];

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

  // The scripted engine answers only for a test, which says so with NYTE_TEST=1.
  const testing = process.env["NYTE_TEST"] === "1";

  if (testing) models.addProvider(SCRIPTED_PROVIDER);

  const publishers = new Set<() => void>();
  const notifyPublishers = (): void => {
    for (const publish of publishers) publish();
  };

  const antigravity = createAntigravityController({
    link,
    onChange: notifyPublishers,
  });
  const antigravityEng = antigravityEngine({
    auth: antigravity,
    link,
    onRunEnd: notifyPublishers,
  });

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

  const namespaces: Namespaces = new Map();
  const mcp = mcpControl();
  const extensions = extensionHost([
    codemodeExtension(namespaces),
    browserExtension(),
    canvasExtension(),
    secretsExtension(),
    questionExtension(),
    webExtension(),
  ]);

  try {
    await runManager({
      socket,
      engines: [
        ...(testing ? [scriptedEngine({ wordDelayMs: SCRIPTED_WORD_DELAY_MS })] : []),
        antigravityEng,
        modelEngine({
          models,
          ready: loadCatalog,
          onRunEnd: notifyPublishers,
          link,
        }),
      ],
      version: VERSION,
      signal: stopping.signal,
      link,
      services: {
        models: accountsService(models, { antigravity }),
        extension: extensions.service,
        mcp: mcp.service,
      },
      async serve(server, signal) {
        await Promise.all([
          extensions.register(server, signal),
          followMcp(server, extensions, VERSION, signal, namespaces, mcp),
          loadCatalog().then(() =>
            publishAccounts(
              server,
              models,
              signal,
              (publish) => {
                publishers.add(publish);

                return () => publishers.delete(publish);
              },
              { antigravity },
            ),
          ),
        ]);
      },
    });
  } finally {
    await antigravityEng.closeAll();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
