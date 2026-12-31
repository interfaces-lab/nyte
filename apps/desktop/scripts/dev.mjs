import { spawn } from "node:child_process";
import { resolve } from "node:path";
import process from "node:process";
import electronBinary from "electron";
import { context } from "esbuild";
import { createServer } from "vite";
/* oxlint-disable nyte-code/no-cross-package-relative-imports -- repo dev scripts share scripts/ helpers without making root a package dependency */
import {
  defaultDevHome,
  findNyteBinary,
  probeServer,
  serverRows,
} from "../../../scripts/server-status.mjs";
import { createTerminal, formatDuration } from "../../../scripts/terminal.mjs";
/* oxlint-enable nyte-code/no-cross-package-relative-imports */
import { mainBuilds } from "./build-main.mjs";

const root = resolve(import.meta.dirname, "..");
const repoRoot = resolve(root, "../..");
const { ELECTRON_RUN_AS_NODE: _ignored, ...env } = process.env;
const home = defaultDevHome(env);
const nyte = findNyteBinary({ env, repoRoot, home });
const term = createTerminal();

let electron;
let restartTimer;
let shuttingDown = false;
const contexts = [];
const built = new Set();

const spin = term.spinner("Starting desktop dev");
const serverProbe = probeServer(home, { env, repoRoot, nyte });
const initialBuild = Promise.withResolvers();

const startRenderer = createServer({
  configFile: resolve(root, "vite.config.ts"),
  mode: "development",
  logLevel: "warn",
  server: { host: "127.0.0.1" },
}).then(async (server) => {
  await server.listen();

  return server;
});

const startMain = Promise.all(
  mainBuilds.map(async (options) => {
    const main = await context({
      ...options,
      plugins: [
        {
          name: "restart-electron",
          setup: (esbuild) =>
            esbuild.onEnd((result) => {
              if (result.errors.length > 0) {
                if (electron === undefined) initialBuild.reject(new Error("Main build failed"));
                else term.fail("Main build failed");

                return;
              }
              if (electron !== undefined) restart();
              else if (built.add(options).size === mainBuilds.length) initialBuild.resolve();
            }),
        },
      ],
    });

    contexts.push(main);
    await main.watch();
  }),
).then(() => initialBuild.promise);

let renderer;

try {
  [renderer] = await Promise.all([startRenderer, startMain]);
} catch (error) {
  spin.stop();
  term.fail(error instanceof Error ? error.message : String(error));
  await shutdown(1);
}

const port = renderer.httpServer.address().port;
const rendererUrl = `http://127.0.0.1:${String(port)}`;
const childEnv = {
  ...env,
  NYTE_HOME: home,
  NYTE_RENDERER_PORT: String(port),
  ...(nyte && !env["NYTE_EXECUTABLE"] ? { NYTE_EXECUTABLE: nyte } : {}),
};

const elapsed = spin.stop();

launch();

void serverProbe.then((status) => {
  const duration = formatDuration(elapsed);

  if (status.state === "running") {
    term.done(`Desktop dev ready (${duration})`, [
      ["Renderer", rendererUrl],
      ...serverRows(status),
    ]);
  } else if (status.state === "unresponsive") {
    term.warn(`Desktop dev ready (${duration}); the Nyte server isn't responding`, {
      rows: [
        ["Renderer", rendererUrl],
        ["Home", status.home],
        ["Socket", status.socket],
      ],
      next: [{ label: "Restart it", command: `nyte server restart --force --home ${home}` }],
    });
  } else {
    const startCommand = env["NYTE_HOME"] ? `NYTE_HOME=${home} pnpm dev:server` : "pnpm dev:server";

    term.done(
      `Desktop dev ready (${duration})`,
      [
        ["Renderer", rendererUrl],
        ["Server", "stopped (waiting for a server)"],
        ["Home", status.home],
        ["Socket", status.socket],
      ],
      [{ label: "Start the dev server", command: startCommand }],
    );
  }
});

process.on("SIGINT", () => void shutdown(0));
process.on("SIGTERM", () => void shutdown(0));

function launch() {
  electron = spawn(electronBinary, [root], { stdio: "inherit", env: childEnv });
  electron.on("exit", (code) => {
    if (!shuttingDown) void shutdown(code ?? 0);
  });
}

function restart() {
  clearTimeout(restartTimer);
  restartTimer = setTimeout(() => {
    const reloading = term.spinner("Restarting Electron");

    electron.removeAllListeners("exit").once("exit", () => {
      launch();
      term.done(`Restarted Electron (${formatDuration(reloading.stop())})`);
    });
    electron.kill("SIGTERM");
  }, 100);
}

async function shutdown(code) {
  if (shuttingDown) return;
  shuttingDown = true;
  clearTimeout(restartTimer);

  if (electron !== undefined && electron.exitCode === null) {
    electron.removeAllListeners("exit");
    electron.kill("SIGTERM");
  }

  await Promise.allSettled([renderer?.close(), ...contexts.map((ctx) => ctx.dispose())]);
  process.exit(code);
}
