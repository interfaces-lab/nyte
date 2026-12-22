import { mkdtempSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { app, BrowserWindow, powerMonitor } from "electron";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { resetElectron } from "../../../test/fake-electron.ts";
import type { ServerSnapshot } from "../server-link.ts";
import { OFFLINE } from "../server-link.ts";
import { SETTLE_MS } from "./auto-relaunch.ts";
import { relaunchWatch } from "./relaunch-watch.ts";
import type { RelaunchWatchPorts } from "./relaunch-watch.ts";
import type { StagedBuild } from "./staged-build.ts";

const STAGED: StagedBuild = {
  version: "0.4.3",
  app: "/updates/Nyte.app",
  builtAt: "2026-12-21T08:16:54.499Z",
  source: { commit: "abc1234", dirty: false },
  parts: ["app"],
};

let home: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "nyte-watch-"));
  vi.useFakeTimers();
  Object.assign(app, { isPackaged: true, isActive: () => false });
  Object.assign(powerMonitor, { getSystemIdleState: () => "idle" });
});

afterEach(() => {
  vi.useRealTimers();
  resetElectron();
  rmSync(home, { recursive: true, force: true });
});

function watched(change: Partial<RelaunchWatchPorts> = {}) {
  const window = new BrowserWindow({ show: false });

  Object.assign(window, { isVisible: () => false, isFullScreen: () => false });
  const installed = vi.fn();
  const notePath = join(home, "quiet-launch.json");
  const watch = relaunchWatch({
    notePath,
    bundle: "/Applications/Nyte.app",
    enabled: () => true,
    windows: () => [window],
    chatWindows: () => [window],
    isCodeWindow: () => false,
    browsing: () => [],
    downloading: () => false,
    server: () => OFFLINE,
    staged: () => STAGED,
    installStaged: installed,
    comeBack: () => false,
    updates: () => undefined,
    ...change,
  });

  watch.start();

  return { window, watch, installed, notePath };
}

const PASS = SETTLE_MS + 20_000;

test.runIf(process.platform === "darwin")(
  "a hidden window with nothing unsaved lets the staged build in, opened hidden",
  () => {
    const { window, watch, installed, notePath } = watched();

    watch.setUnsaved(window, false);
    vi.advanceTimersByTime(PASS);

    expect(installed).toHaveBeenCalledExactlyOnceWith(STAGED, ["-g", "-j"]);
    expect(existsSync(notePath)).toBe(true);
    watch.stop();
  },
);

test.runIf(process.platform === "darwin")(
  "a window that never said it has nothing unsaved, as an older page doesn't, keeps Nyte running",
  () => {
    const { window, watch, installed } = watched();

    vi.advanceTimersByTime(PASS);
    watch.setUnsaved(window, false);
    watch.forget(window);
    vi.advanceTimersByTime(PASS);

    expect(installed).not.toHaveBeenCalled();
    watch.stop();
  },
);

test.runIf(process.platform === "darwin")(
  "an agent's open page holds the restart while its chat works or the server is away, and no longer",
  () => {
    let server: ServerSnapshot = OFFLINE;
    const { window, watch, installed } = watched({
      browsing: () => ["chat_a"],
      server: () => server,
    });

    watch.setUnsaved(window, false);
    vi.advanceTimersByTime(PASS);
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the watch reads only a row's id and status
    const row = (status: string) => ({ id: "chat_a", status }) as ServerSnapshot["rows"][number];

    server = { ...OFFLINE, connected: true, rows: [row("running")] };
    vi.advanceTimersByTime(PASS);
    expect(installed).not.toHaveBeenCalled();

    server = { ...server, rows: [row("completed")] };
    vi.advanceTimersByTime(PASS);
    expect(installed).toHaveBeenCalledTimes(1);
    watch.stop();
  },
);

test.runIf(process.platform === "darwin").each<[string, Partial<RelaunchWatchPorts>]>([
  ["the setting off", { enabled: () => false }],
  ["no staged build", { staged: () => undefined }],
  ["a code window", { isCodeWindow: () => true }],
  ["a download", { downloading: () => true }],
])("%s keeps Nyte running", (_, change) => {
  const { window, watch, installed } = watched(change);

  watch.setUnsaved(window, false);
  vi.advanceTimersByTime(PASS);

  expect(installed).not.toHaveBeenCalled();
  watch.stop();
});

test.runIf(process.platform === "darwin").each([
  ["the app in front", app, { isActive: () => true }],
  ["a locked screen", powerMonitor, { getSystemIdleState: () => "locked" }],
])("%s keeps Nyte running", (_, electron, change) => {
  Object.assign(electron, change);
  const { window, watch, installed } = watched();

  watch.setUnsaved(window, false);
  vi.advanceTimersByTime(PASS);

  expect(installed).not.toHaveBeenCalled();
  watch.stop();
});

test.runIf(process.platform === "darwin")("a window on screen keeps Nyte running", () => {
  const { window, watch, installed } = watched();

  Object.assign(window, { isVisible: () => true });
  watch.setUnsaved(window, false);
  vi.advanceTimersByTime(PASS);

  expect(installed).not.toHaveBeenCalled();
  watch.stop();
});
