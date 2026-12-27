import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";

const target = process.env.NYTE_INSTALL_DIR ?? ".install";
const direct = process.argv.includes("--direct");

execFileSync("node", ["scripts/build-desktop.mjs"], { stdio: "inherit" });
execFileSync("node", ["scripts/build-server.mjs"], { stdio: "inherit" });

mkdirSync(target, { recursive: true });

const app = join(target, direct ? "Nyte.app" : "Nyte.app.next");
rmSync(app, { recursive: true, force: true });
cpSync(".build/Nyte.app", app, { recursive: true });

rmSync(join(target, "server"), { recursive: true, force: true });
cpSync(".build/server", join(target, "server"), { recursive: true });

console.log(`Installed into ${target}`);
