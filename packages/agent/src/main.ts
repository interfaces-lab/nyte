import os from "node:os";
import path from "node:path";
import process from "node:process";
import { extensionHost } from "@nyte-ai/sdk/server";
import { acpEngine } from "./acp/engine.ts";
import { apiEngine } from "./api/engine.ts";
import { browserExtension } from "./extensions/browser.ts";
import { canvasExtension } from "./extensions/canvas.ts";
import { codemodeExtension } from "./extensions/codemode.ts";
import type { Namespaces } from "./extensions/codemode.ts";
import { followMcp, mcpControl } from "./extensions/mcp.ts";
import { questionExtension } from "./extensions/question.ts";
import { secretsExtension } from "./extensions/secrets.ts";
import { webExtension } from "./extensions/web/index.ts";
import { harnessEngine } from "./harness/engine.ts";
import { createLink } from "./link.ts";
import { runManager } from "./manager.ts";
import type { ProviderEngine } from "./providers/provider.ts";
import { createProviders } from "./providers/registry.ts";
import { SCRIPTED_PROVIDER, scriptedEngine } from "./scripted.ts";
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
  const home = process.env["NYTE_HOME"] ?? path.join(os.homedir(), ".nyte");

  const testing = process.env["NYTE_TEST"] === "1";

  const api = apiEngine({ link, home });
  const agents: ProviderEngine[] = testing ? [] : [harnessEngine({ link }), acpEngine({ link })];

  const providers = createProviders({
    engines: [api, ...agents],
    scripted: testing
      ? {
          provider: SCRIPTED_PROVIDER,
          engine: scriptedEngine({ wordDelayMs: SCRIPTED_WORD_DELAY_MS }),
        }
      : undefined,
  });

  const looks = (engine: ProviderEngine): Promise<void> =>
    engine.refresh(stopping.signal).catch((error: unknown) => {
      console.error(
        `the ${engine.name} engine couldn't load its providers: ${error instanceof Error ? error.message : String(error)}`,
      );
    });

  const apiLooked = looks(api);

  for (const engine of agents) void looks(engine);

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
      engines: providers.engines,
      version: VERSION,
      signal: stopping.signal,
      link,
      services: {
        models: providers.service,
        extension: extensions.service,
        mcp: mcp.service,
      },
      async serve(server, signal) {
        await Promise.all([
          extensions.register(server, signal),
          followMcp(server, extensions, VERSION, signal, namespaces, mcp),
          apiLooked.then(() => providers.publish(server, signal)),
        ]);
      },
    });
  } finally {
    await providers.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
