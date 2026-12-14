import { fileURLToPath } from "node:url";
import process from "node:process";
import refresh from "solid-refresh/babel";
import { createRunnableDevEnvironment, createServer, isRunnableDevEnvironment } from "vite";
import type { RunnableDevEnvironment, ViteDevServer } from "vite";
import solid from "vite-plugin-solid";
import { hot, message, notice } from "./host.ts";

const TUI = fileURLToPath(new URL("..", import.meta.url));

const ENTRY = fileURLToPath(new URL("entry.ts", import.meta.url));

const REFRESH = fileURLToPath(new URL("refresh.ts", import.meta.url));

/** The id solid-refresh's transform imports its runtime from, which `refresh.ts` stands in for. */
export const RUNTIME = "/@solid-refresh";

/** Set when a reload failed. Vite's runner then holds no app code, so the next save loads it all again. */
export const reloads = { broken: false };

/** Shows why a reload failed. */
export function failed(cause: unknown): void {
  reloads.broken = true;
  notice(`Reload failed: ${message(cause)}`);
}

/**
 * Drops every module and what it left in Vite's hot data, as a browser's reload does. The runner
 * keeps a module's hot context, and so its data and accept callbacks, across a full reload, and
 * solid-refresh would go on patching the first generation's components, which are off screen.
 */
export function forget(tui: RunnableDevEnvironment): void {
  const client = tui.runner.hmrClient;

  tui.runner.evaluatedModules.clear();

  if (client === undefined) return;

  for (const path of client.dataMap.keys()) client.dataMap.set(path, {});

  for (const module of client.hotModulesMap.values()) module.callbacks = [];
  client.disposeMap.clear();
  client.pruneMap.clear();
  client.customListenersMap.clear();
}

/** Loads the app again from scratch, after a reload that failed. */
export async function reload(tui: RunnableDevEnvironment): Promise<void> {
  forget(tui);

  try {
    await tui.runner.import(ENTRY);
    reloads.broken = false;
  } catch (cause) {
    failed(cause);
  }
}

/**
 * Vite with one runnable environment, `tui`, that compiles Solid for opentui and adds solid-refresh.
 * Solid, solid-refresh and @opentui/solid load through Vite, so the app and its renderer share one
 * Solid, the dev build that solid-refresh needs. @opentui/core loads outside it: it is native, and
 * the renderer outlives every reload.
 */
export function openVite(): Promise<ViteDevServer> {
  return createServer({
    root: TUI,
    configFile: false,
    envFile: false,
    appType: "custom",
    clearScreen: false,
    logLevel: "silent",
    server: { middlewareMode: true, ws: false },
    plugins: [
      {
        name: "nyte-tui-refresh",
        enforce: "pre",
        load(id) {
          return id === RUNTIME ? `export * from ${JSON.stringify(REFRESH)};` : undefined;
        },
        hotUpdate() {
          const environment = this.environment;

          if (!reloads.broken || environment.name !== "tui") return undefined;

          if (!isRunnableDevEnvironment(environment)) return undefined;
          void reload(environment);

          return [];
        },
      },
      solid({
        hot: false,
        dev: true,
        solid: { generate: "universal", moduleName: "@opentui/solid" },
        babel: { plugins: [[refresh, { bundler: "vite" }]] },
      }),
    ],
    environments: {
      tui: {
        consumer: "server",
        resolve: {
          conditions: ["bun", "development", "module", "import", "default"],
          externalConditions: ["bun", "node"],
          noExternal: ["solid-js", "solid-refresh", "@opentui/solid"],
          external: ["@opentui/core"],
        },
        optimizeDeps: { noDiscovery: true, include: [] },
        dev: {
          createEnvironment: (name, config) =>
            createRunnableDevEnvironment(name, config, {
              runnerOptions: {
                sourcemapInterceptor: false,
                hmr: {
                  logger: {
                    debug() {},
                    error(cause: unknown) {
                      if (typeof cause === "string" && cause.startsWith("Failed to reload")) return;
                      failed(cause);
                    },
                  },
                },
              },
            }),
        },
      },
    },
  });
}

const server = await openVite();

const tui = server.environments["tui"];

if (tui === undefined || !isRunnableDevEnvironment(tui)) {
  await server.close();
  throw new Error("Vite didn't make a runnable environment for the TUI.");
}

hot.reset = () => forget(tui);
await tui.runner.import(ENTRY);

const status = await (hot.finished ?? Promise.resolve(1));

await server.close();
process.exit(status);
