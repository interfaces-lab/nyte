import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { stageCli } from "./native/cli.ts";
import {
  readServerDrift,
  restartIfSafe,
  restartServer,
  startServer,
  stopServer,
} from "./server-control.ts";
import type { ServerControl } from "./server-control.ts";

const folders: string[] = [];

afterEach(async () => {
  await Promise.all(
    folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })),
  );
});

interface Running {
  readonly version: string;
  readonly build: string;
}

function fakeNyteScript(version: string, build: string): string {
  const running = JSON.stringify({ state: "running", version, build, this_build: build });

  return [
    "#!/bin/sh",
    'echo "$0 $*" >> "$NYTE_HOME/calls"',
    `if [ "$1" = --version ]; then echo ${version}; exit 0; fi`,
    'if [ -f "$NYTE_HOME/refuses" ]; then case "$*" in *--if-safe*) exit "$(cat "$NYTE_HOME/refuses")" ;; esac; fi',
    'case "$2" in',
    `  status) sed 's/"this_build":"[^"]*"/"this_build":"${build}"/' "$NYTE_HOME/status.json" ;;`,
    `  start|restart) echo '${running}' > "$NYTE_HOME/status.json" ;;`,
    `  stop) echo '{"state":"stopped","version":"","build":"","this_build":""}' > "$NYTE_HOME/status.json" ;;`,
    "esac",
    "",
  ].join("\n");
}

async function setUp(installed: Running, running: Running | undefined) {
  const root = await mkdtemp(join(tmpdir(), "nyte-server-control-"));
  folders.push(root);
  const nyteHome = join(root, "home");
  const resources = join(root, "Nyte.app", "Contents", "Resources");
  await mkdir(nyteHome, { recursive: true });
  await mkdir(resources, { recursive: true });
  await writeFile(
    join(nyteHome, "status.json"),
    JSON.stringify(
      running === undefined
        ? { state: "stopped", version: "", build: "", this_build: "" }
        : { state: "running", ...running, this_build: "" },
    ),
  );
  await writeFile(join(resources, "nyte.version"), `${installed.version}\n`);
  await writeFile(join(resources, "nyte"), fakeNyteScript(installed.version, installed.build));
  await chmod(join(resources, "nyte"), 0o755);
  for (const name of ["nyte-tui", "nyte-agent.cjs", "codemode-worker.cjs", "quickjs.wasm"]) {
    await writeFile(join(resources, name), name);
  }

  const nyte = await stageCli({ resources, stages: join(root, "cli") });
  const reload = vi.fn<() => void>();
  const control: ServerControl = {
    command: { nyte, nyteHome, node: process.execPath },
    reload,
  };
  const calls = async () =>
    (await readFile(join(nyteHome, "calls"), "utf8").catch(() => ""))
      .trim()
      .split("\n")
      .filter(Boolean);

  return { root, resources, nyte, control, reload, calls };
}

const installed = { version: "1.2.3", build: "aaa" };

describe("server control", () => {
  test("starts the server from the staged copy, which outlives the bundle it came from", async () => {
    const app = await setUp(installed, undefined);

    expect(app.nyte.startsWith(`${app.resources}/`)).toBe(false);
    await rm(join(app.root, "Nyte.app"), { recursive: true });
    await startServer(app.control);

    expect(await app.calls()).toEqual([
      `${app.nyte} server status --json --home ${app.control.command.nyteHome}`,
      `${app.nyte} server start --home ${app.control.command.nyteHome} --node ${process.execPath}`,
    ]);
    expect(app.reload).toHaveBeenCalledOnce();
  });

  test("starting leaves a running server alone, on any build, and reloads nothing", async () => {
    const app = await setUp(installed, { version: "1.3.0", build: "bbb" });

    await startServer(app.control);

    expect((await app.calls()).map((call) => call.split(" ").slice(1, 3).join(" "))).toEqual([
      "server status",
    ]);
    expect(app.reload).not.toHaveBeenCalled();
  });

  test("restart runs this app's build and reloads the windows; stop reloads nothing", async () => {
    const app = await setUp(installed, { version: "1.3.0", build: "bbb" });

    await restartServer(app.control);

    expect(app.reload).toHaveBeenCalledOnce();
    await expect(readServerDrift(app.control)).resolves.toEqual({
      running: installed,
      installed,
    });

    await stopServer(app.control);

    expect(app.reload).toHaveBeenCalledOnce();
    expect((await app.calls()).filter((call) => / server (restart|stop) /u.test(call))).toEqual([
      `${app.nyte} server restart --home ${app.control.command.nyteHome} --node ${process.execPath}`,
      `${app.nyte} server stop --home ${app.control.command.nyteHome}`,
    ]);
    await expect(readServerDrift(app.control)).resolves.toEqual({ running: undefined, installed });
  });

  test("a safe restart leaves a server that refuses running, and tells a refusal from a failure", async () => {
    const running = { version: "1.1.0", build: "bbb" };
    const app = await setUp(installed, running);
    const refuses = join(app.control.command.nyteHome, "refuses");

    await writeFile(refuses, "3");
    await expect(restartIfSafe(app.control)).resolves.toBe(false);
    await expect(readServerDrift(app.control)).resolves.toEqual({ running, installed });
    expect(app.reload).not.toHaveBeenCalled();

    await writeFile(refuses, "1");
    await expect(restartIfSafe(app.control)).rejects.toThrow("Command failed");
    expect(app.reload).not.toHaveBeenCalled();

    await rm(refuses);
    await expect(restartIfSafe(app.control)).resolves.toBe(true);
    expect(app.reload).toHaveBeenCalledOnce();
    expect(await app.calls()).toContain(
      `${app.nyte} server restart --home ${app.control.command.nyteHome} --node ${process.execPath} --if-safe`,
    );
  });

  test("drift names the build that runs and the one this app would start", async () => {
    const newer = await setUp(installed, { version: "1.3.0", build: "bbb" });

    await expect(readServerDrift(newer.control)).resolves.toEqual({
      running: { version: "1.3.0", build: "bbb" },
      installed,
    });
  });
});
