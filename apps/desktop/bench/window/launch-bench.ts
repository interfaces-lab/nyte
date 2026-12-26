import { execFile } from "node:child_process";
import { closeSync, constants } from "node:fs";
import { access, copyFile, mkdir, readFile, rm } from "node:fs/promises";
import { connect } from "node:net";
import { homedir, loadavg, tmpdir, userInfo } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import { takeElectronLock } from "../../test/electron-lock.ts";
import metadata from "../../package.json" with { type: "json" };
import { launchApp } from "./bench-app.ts";
import type { BenchApp } from "./bench-app.ts";
import { now, probe, readyWindow, waitFor } from "./bench-driver.ts";
import type { BenchOptions } from "./bench-driver.ts";
import { scratchFolder } from "./bench-server.ts";
import { launchTimeline, summarizeLaunches } from "./launch-timeline.ts";
import type { LaunchSummary, SocketFrame } from "./launch-timeline.ts";

const execute = promisify(execFile);

const DESKTOP = resolve(import.meta.dirname, "../..");
const REPO = resolve(DESKTOP, "../..");

// WARNING: only this build may run here. It keeps its server's home in its user data; Nyte's own would open ~/.nyte.
const APP = "Nyte Update Test";

export interface LaunchRun {
  readonly label: string;
  readonly load: number;
  readonly steps: Readonly<Record<string, number>>;
  readonly emptyFrames: number;
}

export interface LaunchReport {
  readonly app: string;
  /** The launch right after an install, which stages the server and its runtime. */
  readonly first: LaunchRun;
  readonly cold: LaunchSummary;
  readonly runs: readonly LaunchRun[];
}

async function packagedApp(scratch: string): Promise<string> {
  const given = process.env["WINDOW_BENCH_APP"];

  if (given !== undefined && given !== "") return given;
  const env = {
    ...process.env,
    NYTE_RELEASE_VERSION: metadata.version,
    NYTE_DESKTOP_BUILD: APP,
    NYTE_SIGN_TIMESTAMP: "none",
  };
  const run = (command: string, args: readonly string[], cwd: string): Promise<unknown> =>
    execute(command, args, { cwd, env, maxBuffer: 64 * 1024 * 1024 });

  await access(join(DESKTOP, "resources/adblock.generated.bin"), constants.R_OK).catch(() =>
    run("pnpm", ["adblock"], DESKTOP),
  );
  await run("pnpm", ["--dir", "packages/agent", "build"], REPO);
  await run("pnpm", ["--dir", "apps/tui", "build"], REPO);
  await run("sh", ["scripts/build.sh", "-p", "4"], join(REPO, "server"));
  await run(
    process.execPath,
    [
      "node_modules/electron-builder/out/cli/cli.js",
      "--config",
      "bench/window/launch-app.config.ts",
      "--mac",
      "dir",
      "--arm64",
      "--publish",
      "never",
      `--config.directories.output=${join(scratch, "app")}`,
    ],
    DESKTOP,
  );

  return join(scratch, "app", "mac-arm64", `${APP}.app`);
}

function dockEnvironment(home: string): NodeJS.ProcessEnv {
  return {
    HOME: home,
    ZDOTDIR: process.env["WINDOW_BENCH_ZDOTDIR"] ?? homedir(),
    USER: userInfo().username,
    LOGNAME: userInfo().username,
    SHELL: "/bin/zsh",
    PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
    TMPDIR: tmpdir(),
    NYTE_OFFLINE: "1",
    WINDOW_BENCH_SOCKET: "1",
  };
}

function connects(path: string): Promise<boolean> {
  return new Promise((done) => {
    const socket = connect(path);

    socket.once("connect", () => {
      socket.destroy();
      done(true);
    });
    socket.once("error", () => done(false));
  });
}

const WORKSPACES = 6;

async function addWorkspaces(nyte: string, home: string, folder: string): Promise<void> {
  for (let index = 1; index <= WORKSPACES; index += 1) {
    const path = join(folder, `project-${String(index)}`);

    await execute("git", ["init", "--quiet", path]);
    const params = JSON.stringify({ id: `workspace_${crypto.randomUUID()}`, path });

    await execute(nyte, ["api", "call", "workspaces.add", params, "--home", home]);
  }
}

async function firstAnswer(path: string, stop: AbortSignal): Promise<number | undefined> {
  while (!stop.aborted) {
    if (await connects(path)) return now();
    await sleep(4);
  }

  return undefined;
}

export async function launches(options: BenchOptions): Promise<LaunchReport> {
  if (process.platform !== "darwin") throw new Error("The launch section needs macOS.");
  const seed = process.env["WINDOW_BENCH_STORE"];

  if (seed === undefined) throw new Error("Set WINDOW_BENCH_STORE to a seeded nyte.db to copy.");
  const scratch = await scratchFolder("app-");
  const app = await packagedApp(scratch);
  const lock = await takeElectronLock();
  const userData = await scratchFolder("u-");
  const home = join(scratch, "home");
  const server = join(userData, "nyte", "server");
  const nyte = join(app, "Contents", "Resources", "nyte");
  const nyteServer = (...args: string[]): Promise<{ stdout: string }> =>
    execute(nyte, ["server", ...args, "--home", join(userData, "nyte")], {
      env: dockEnvironment(home),
    });

  await mkdir(server, { recursive: true });
  await mkdir(home, { recursive: true });
  await copyFile(seed, join(server, "nyte.db"), constants.COPYFILE_FICLONE);

  const launch = async (
    label: string,
    measure: "sidebar" | "transcript",
    then: (opened: BenchApp, id: number) => Promise<unknown>,
  ): Promise<LaunchRun> => {
    const { stdout } = await nyteServer("status", "--json");

    if (!stdout.includes('"state":"stopped"')) throw new Error(`A server still runs: ${stdout}`);
    const load = loadavg()[0] ?? 0;
    const watching = new AbortController();
    const spawned = now();
    const answered = firstAnswer(join(server, "nyte.sock"), watching.signal);
    const opened = await launchApp({
      executable: join(app, "Contents", "MacOS", APP),
      env: dockEnvironment(home),
      userData,
      shots: options.out,
      prefix: label,
    });

    try {
      const { record, timing } = await readyWindow(opened, label, ["sidebar", measure]);

      await sleep(1200);
      const [seen, marks, page, log, answers] = await Promise.all([
        probe(opened, record.id),
        opened.evaluate((_electron, _arg, main) => main.launch),
        opened.inPage<{ opened?: number; frames: SocketFrame[] }>(
          record.id,
          "window.__windowBenchSocket",
        ),
        readFile(join(server, "server.log"), "utf8"),
        answered,
      ]);

      if (seen === undefined) throw new Error("The page has no probe");
      const steps = launchTimeline({
        spawned,
        marks,
        record,
        probe: seen,
        frames: page.frames,
        ...(page.opened === undefined ? {} : { opened: page.opened }),
        log,
        ...(answers === undefined ? {} : { answers }),
      });

      console.log(`${label} at load ${load.toFixed(1)}: ${JSON.stringify(steps)}`);
      await then(opened, record.id);

      return { label, load, steps, emptyFrames: timing.emptyFrames };
    } finally {
      watching.abort();
      await opened.close();
    }
  };

  try {
    const first = await launch("first", "sidebar", async (opened, id) => {
      await addWorkspaces(nyte, join(userData, "nyte"), join(scratch, "code"));
      await opened.inPage(
        id,
        `document.querySelector('[data-testid="chat-row"] [data-slot="row-primary"]').click()`,
      );
      await waitFor(
        async () => ((await probe(opened, id))?.firsts.transcript === undefined ? undefined : true),
        "a chat's transcript",
      );
      await sleep(1500);
    });
    const runs: LaunchRun[] = [];

    for (let index = 0; index < options.coldLaunches; index += 1) {
      runs.push(
        await launch(`launch-${String(index + 1).padStart(2, "0")}`, "transcript", () => sleep(0)),
      );
    }

    return { app, first, cold: summarizeLaunches(runs), runs };
  } finally {
    await nyteServer("stop").catch((cause: unknown) => console.error("stop the server", cause));
    closeSync(lock);
    await rm(userData, { recursive: true, force: true });
    await rm(scratch, { recursive: true, force: true });
  }
}
