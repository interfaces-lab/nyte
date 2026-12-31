import { execFile } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { promisify } from "node:util";
import type { Point } from "./timeline.ts";

const run = promisify(execFile);
const DEVICE = "Nyte Bench";
const MODEL = "iPhone 17 Pro";
const BUNDLE = "dev.nyte.ios.preview";

/** The bench's own simulator, with the app under test on it. */
export interface Simulator {
  install(app: string): Promise<void>;
  /** Removes the app with everything it saved, its Tailscale keys included. */
  clear(): Promise<void>;
  launch(settings: Readonly<Record<string, string>>): Promise<void>;
  /** Freezes the app, which iOS does soon after it leaves the screen and a simulator doesn't. */
  suspend(): void;
  open(): Promise<void>;
  quit(): Promise<void>;
  home(): Promise<void>;
  tap(label: string): Promise<void>;
  points(): readonly Point[];
  screenshot(path: string): Promise<void>;
}

/** Boots the bench's simulator, and makes it the first time. */
export async function bootSimulator(): Promise<Simulator> {
  const simctl = async (...args: string[]): Promise<string> =>
    (await run("xcrun", ["simctl", ...args], { timeout: 120_000 })).stdout.trim();
  const listed: {
    devices: Record<string, { name: string; udid: string; state: string }[]>;
  } = JSON.parse(await simctl("list", "devices", "available", "-j"));
  const found = Object.values(listed.devices)
    .flat()
    .find((device) => device.name === DEVICE);
  const udid = found?.udid ?? (await simctl("create", DEVICE, MODEL));
  if (found?.state !== "Booted") await simctl("boot", udid);
  await simctl("bootstatus", udid, "-b");
  const axe = (...args: string[]) => run("axe", [...args, "--udid", udid], { timeout: 30_000 });
  let timeline: string | undefined;
  let suspended: number | undefined;
  const thaw = (): void => {
    if (suspended !== undefined) process.kill(suspended, "SIGCONT");
    suspended = undefined;
  };
  const points = (): readonly Point[] =>
    timeline === undefined || !existsSync(timeline)
      ? []
      : readFileSync(timeline, "utf8")
          .split("\n")
          .slice(0, -1)
          .map((line): Point => JSON.parse(line));

  return {
    async install(app) {
      await simctl("install", udid, app);
      const data = await simctl("get_app_container", udid, BUNDLE, "data");
      timeline = join(data, "Documents/timeline.ndjson");
    },
    async clear() {
      await simctl("uninstall", udid, BUNDLE);
      await simctl("keychain", udid, "reset");
    },
    async launch(settings) {
      if (timeline !== undefined) rmSync(timeline, { force: true });
      const env = Object.fromEntries(
        Object.entries(settings).map(([name, value]) => [`SIMCTL_CHILD_NYTE_BENCH_${name}`, value]),
      );
      await run("xcrun", ["simctl", "launch", "--terminate-running-process", udid, BUNDLE], {
        env: { ...process.env, ...env },
        timeout: 60_000,
      });
    },
    suspend() {
      const pid = points().find((point) => point.name === "background")?.pid;
      if (pid === undefined) throw new Error("The app hasn't gone to the background.");
      process.kill(pid, "SIGSTOP");
      suspended = pid;
    },
    async open() {
      thaw();
      await simctl("launch", udid, BUNDLE);
    },
    async quit() {
      thaw();
      await simctl("terminate", udid, BUNDLE).catch(() => undefined);
    },
    async home() {
      await axe("button", "home");
    },
    async tap(label) {
      for (let left = 8; ; left -= 1) {
        try {
          await axe("tap", "--agent", "--label-contains", label);
          return;
        } catch (cause) {
          if (left === 0) throw cause;
          await pause(500);
        }
      }
    },
    points,
    async screenshot(path) {
      await simctl("io", udid, "screenshot", path);
    },
  };
}
