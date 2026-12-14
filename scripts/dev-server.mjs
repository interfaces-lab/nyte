import { execFileSync, spawn } from "node:child_process";
import { watch } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";

const serverDir = resolve(import.meta.dirname, "../server");
const nyte = join(serverDir, "nyte");
const home = process.env["NYTE_HOME"] ?? join(homedir(), ".nyte-dev");
const command = process.argv.slice(2);

const server = (...args) =>
  execFileSync(nyte, ["server", ...args, "--home", home], { stdio: "inherit" });
const build = () => execFileSync("sh", ["scripts/build.sh"], { cwd: serverDir, stdio: "inherit" });

if (command[0] === "stop") {
  server("stop");
  process.exit(0);
}

build();

const status = JSON.parse(
  execFileSync(nyte, ["server", "status", "--json", "--home", home], { encoding: "utf8" }),
);

if (status.state === "stopped") server("start");
else if (status.build !== status.this_build) server("restart");

if (command.length === 0) process.exit(0);

let reload;

watch(serverDir, { recursive: true }, (_, file) => {
  if (!file?.endsWith(".go") || file.endsWith("_test.go")) return;
  clearTimeout(reload);
  reload = setTimeout(() => {
    try {
      build();
      server("restart");
    } catch {
      process.stderr.write("The server wasn't reloaded; the one before keeps running.\n");
    }
  }, 200);
});

const child = spawn(command[0], command.slice(1), {
  stdio: "inherit",
  env: { ...process.env, NYTE_HOME: home, NYTE_EXECUTABLE: nyte },
});

process.on("SIGINT", () => {});
process.on("SIGHUP", () => {});
process.on("SIGTERM", () => child.kill("SIGTERM"));
child.on("exit", (code) => process.exit(code ?? 1));
