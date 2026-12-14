import { spawn } from "node:child_process";
import { resolve } from "node:path";
import process from "node:process";
import electronBinary from "electron";
import { context } from "esbuild";
import { createServer } from "vite";
import { mainBuilds } from "./build-main.mjs";

const root = resolve(import.meta.dirname, "..");
const { ELECTRON_RUN_AS_NODE: _ignored, ...env } = process.env;

let electron;
let restartTimer;
const built = new Set();

const renderer = await createServer({
  configFile: resolve(root, "vite.config.ts"),
  mode: "development",
  server: { host: "127.0.0.1" },
});

await renderer.listen();

function launch() {
  electron = spawn(electronBinary, [root], {
    stdio: "inherit",
    env: { ...env, NYTE_RENDERER_PORT: String(renderer.httpServer.address().port) },
  });
  electron.on("exit", (code) => process.exit(code ?? 1));
}

function restart() {
  clearTimeout(restartTimer);
  restartTimer = setTimeout(() => {
    electron.removeAllListeners("exit").once("exit", launch);
    electron.kill("SIGTERM");
  }, 100);
}

for (const options of mainBuilds) {
  const main = await context({
    ...options,
    plugins: [
      {
        name: "restart-electron",
        setup: (esbuild) =>
          esbuild.onEnd((result) => {
            if (result.errors.length > 0) return;
            if (electron !== undefined) restart();
            else if (built.add(options).size === mainBuilds.length) launch();
          }),
      },
    ],
  });

  await main.watch();
}
