import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { extensionHost } from "@nyte-ai/sdk/server";
import { ACP_AGENTS } from "./acp/agents.ts";
import { acpHarness } from "./acp/harness.ts";
import { apiEngine } from "./api/engine.ts";
import { agentUpdatesExtension } from "./extensions/agent-updates.ts";
import { canvasExtension } from "./extensions/canvas.ts";
import { codeExtension } from "./extensions/code.ts";
import { codemodeExtension } from "./extensions/codemode.ts";
import type { Namespaces } from "./extensions/codemode.ts";
import { loadExtensions } from "./extensions/load.ts";
import { followMcp, mcpControl } from "./extensions/mcp.ts";
import { webExtension } from "./extensions/web/index.ts";
import { harnessEngine } from "./harness/engine.ts";
import { importsService } from "./harness/imports.ts";
import { createLink } from "./link.ts";
import { runManager } from "./manager.ts";
import type { ProviderEngine } from "./providers/provider.ts";
import { createProviders } from "./providers/registry.ts";
import { errorMessage } from "./read.ts";
import { SCRIPTED_PROVIDER, scriptedEngine } from "./scripted.ts";
import { VERSION } from "./version.ts";

declare const NYTE_EXTENSIONS_BESIDE: boolean | undefined;

const EXTENSIONS_FOLDER =
  typeof NYTE_EXTENSIONS_BESIDE === "boolean" ? "./extensions/" : "../extensions/";

async function main(): Promise<void> {
  // WARNING: children that inherit ELECTRON_RUN_AS_NODE start any Electron app as Node.
  delete process.env["ELECTRON_RUN_AS_NODE"];

  const socketPath = process.argv[2];

  if (socketPath === undefined) {
    throw new Error("Give the server's engine socket: node main.ts $NYTE_HOME/server/engine.sock");
  }

  const shutdownController = new AbortController();

  process.once("SIGINT", () => shutdownController.abort());
  process.once("SIGTERM", () => shutdownController.abort());

  const link = createLink();
  const nyteHomeDir = process.env["NYTE_HOME"] ?? path.join(os.homedir(), ".nyte");
  const isTestMode = process.env["NYTE_TEST"] === "1";
  const api = apiEngine({ link, home: nyteHomeDir });
  const harnesses = isTestMode ? undefined : harnessEngine({ link, nyteHome: nyteHomeDir });
  const externalEngines: ProviderEngine[] =
    harnesses === undefined
      ? []
      : [
          harnesses,
          harnessEngine({
            kind: "acp",
            link,
            harnesses: ACP_AGENTS.map((agent) => acpHarness(agent)),
          }),
        ];
  const providers = createProviders({
    engines: [api, ...externalEngines],
    scripted: isTestMode
      ? { provider: SCRIPTED_PROVIDER, engine: scriptedEngine({ wordDelayMs: 30 }) }
      : undefined,
  });

  const refreshEngine = (engine: ProviderEngine): Promise<void> =>
    providers.look(engine, shutdownController.signal).catch((error: unknown) => {
      console.error(
        `the ${engine.name} engine couldn't load its providers: ${errorMessage(error)}`,
      );
    });

  const initialApiRefresh = refreshEngine(api);

  for (const engine of externalEngines) void refreshEngine(engine);

  const namespaces: Namespaces = new Map();
  const mcp = mcpControl();
  const bundled = [
    codemodeExtension(namespaces),
    canvasExtension(path.join(nyteHomeDir, "agent", "skills", "canvas")),
    codeExtension(path.join(nyteHomeDir, "agent", "skills", "nyte-code")),
    webExtension(),
    ...(harnesses === undefined
      ? []
      : [agentUpdatesExtension((on) => harnesses.updateAutomatically(on))]),
  ];
  const loaded = await loadExtensions(
    [
      fileURLToPath(new URL(EXTENSIONS_FOLDER, import.meta.url)),
      path.join(nyteHomeDir, "agent", "extensions"),
    ],
    new Set(bundled.map((extension) => extension.manifest.name)),
  );

  for (const result of loaded) {
    if (result.kind === "failed") {
      console.error(`the extension at ${result.path} couldn't load: ${result.reason}`);
    }
  }

  const extensions = extensionHost([
    ...bundled,
    ...loaded.flatMap((result) => (result.kind === "loaded" ? [result.extension] : [])),
  ]);

  try {
    await runManager({
      socket: socketPath,
      engines: providers.engines,
      version: VERSION,
      signal: shutdownController.signal,
      link,
      services: {
        models: providers.service,
        extension: extensions.service,
        mcp: mcp.service,
        imports: importsService(),
      },
      async serve(server, signal) {
        await Promise.all([
          extensions.register(server, signal),
          followMcp(server, extensions, VERSION, signal, namespaces, mcp),
          initialApiRefresh.then(() => providers.publish(server, signal)),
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
