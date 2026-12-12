import { spawn } from "node:child_process";
import { resolve } from "node:path";

// WARNING: Nyte.app's terminals set ELECTRON_RUN_AS_NODE, which starts Electron as plain Node; relaunch without it.
if (process.env["ELECTRON_RUN_AS_NODE"] === undefined) {
  await import("./index.js");
} else {
  const { ELECTRON_RUN_AS_NODE: _ignored, ...env } = process.env;
  const appFolder = resolve(import.meta.dirname, "../..");
  const electron = spawn(process.execPath, [appFolder, ...process.argv.slice(2)], {
    env,
    stdio: "inherit",
  });
  electron.on("exit", (code, signal) => {
    process.exit(code ?? (signal === null ? 0 : 1));
  });
}
