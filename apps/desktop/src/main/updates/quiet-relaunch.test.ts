import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { noteQuietLaunch, reopenQuietly, takeQuietLaunch } from "./quiet-relaunch.ts";

const homes: string[] = [];

afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

function folder(): string {
  const home = mkdtempSync(join(tmpdir(), "nyte-quiet-"));

  homes.push(home);

  return home;
}

const SCREEN = { x: 0, y: 25, width: 1440, height: 875 };
const WINDOW = { x: 100, y: 80, width: 900, height: 700 };

test("a hidden launch right after a quiet restart puts the window back where it was, once", () => {
  const path = join(folder(), "quiet-launch.json");

  noteQuietLaunch(path, WINDOW, 1000);
  expect(takeQuietLaunch(path, { hidden: true, workAreas: [SCREEN], now: 2000 })).toEqual({
    window: WINDOW,
  });
  expect(existsSync(path)).toBe(false);
  expect(takeQuietLaunch(path, { hidden: true, workAreas: [SCREEN], now: 2000 })).toBeUndefined();
});

test("Nyte comes back with no window when it had none", () => {
  const path = join(folder(), "quiet-launch.json");

  noteQuietLaunch(path, undefined, 1000);
  expect(takeQuietLaunch(path, { hidden: true, workAreas: [SCREEN], now: 2000 })).toEqual({
    window: undefined,
  });
});

test("a launch by the person, or long after the note, is an ordinary one", () => {
  const path = join(folder(), "quiet-launch.json");

  noteQuietLaunch(path, WINDOW, 1000);
  expect(takeQuietLaunch(path, { hidden: false, workAreas: [SCREEN], now: 2000 })).toBeUndefined();
  expect(existsSync(path)).toBe(false);
  noteQuietLaunch(path, WINDOW, 1000);
  expect(
    takeQuietLaunch(path, { hidden: true, workAreas: [SCREEN], now: 1000 + 11 * 60_000 }),
  ).toBeUndefined();
  writeFileSync(path, "{");
  expect(takeQuietLaunch(path, { hidden: true, workAreas: [SCREEN] })).toBeUndefined();
});

test("a window from a display that is gone lands on one that is there", () => {
  const path = join(folder(), "quiet-launch.json");

  noteQuietLaunch(path, { ...WINDOW, x: 4000 }, 1000);
  const launch = takeQuietLaunch(path, { hidden: true, workAreas: [SCREEN], now: 2000 });

  expect(launch?.window).toEqual({ x: 540, y: 80, width: 900, height: 700 });
});

test.runIf(process.platform === "darwin")(
  "the helper opens Nyte hidden, once the new version is in place and signed",
  () => {
    const bundle = join(folder(), "Nyte.app");
    let helper: { script: string; args: readonly string[] } | undefined;

    mkdirSync(join(bundle, "Contents", "MacOS"), { recursive: true });
    writeFileSync(join(bundle, "Contents", "MacOS", "Nyte"), "#!/bin/sh\n", { mode: 0o755 });
    writeFileSync(
      join(bundle, "Contents", "Info.plist"),
      `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleExecutable</key><string>Nyte</string><key>CFBundleIdentifier</key><string>sh.nyte.test</string><key>CFBundleShortVersionString</key><string>0.4.3</string></dict></plist>`,
    );
    execFileSync("/usr/bin/codesign", ["--sign", "-", bundle], { stdio: "ignore" });
    reopenQuietly({ bundle, version: "0.4.3", pid: 999_999 }, (script, args) => {
      helper = { script, args };
    });
    if (helper === undefined) throw new Error("no helper ran");
    const started = performance.now();
    const opened = execFileSync("/bin/sh", ["-c", helper.script, "nyte-reopen", ...helper.args], {
      encoding: "utf8",
      env: { ...process.env, NYTE_SWAP_OPEN: "echo" },
    });

    expect(opened.trim()).toBe(`-g -j ${bundle}`);
    expect(performance.now() - started).toBeLessThan(5000);
  },
);
