import { app, powerMonitor } from "electron";
import type { BrowserWindow } from "electron";
import { runWorking } from "../server-link.ts";
import type { ServerSnapshot } from "../server-link.ts";
import { autoRelaunch } from "./auto-relaunch.ts";
import {
  forgetQuietLaunch,
  noteQuietLaunch,
  OPEN_HIDDEN,
  reopenQuietly,
} from "./quiet-relaunch.ts";
import type { StagedBuild } from "./staged-build.ts";
import type { registerUpdates } from "./updates.ts";

const CHECK_MS = 10_000;

export interface RelaunchWatchPorts {
  readonly notePath: string;
  readonly bundle: string;
  readonly enabled: () => boolean;
  readonly windows: () => readonly BrowserWindow[];
  readonly chatWindows: () => readonly BrowserWindow[];
  readonly isCodeWindow: (window: BrowserWindow) => boolean;
  readonly browsing: () => readonly string[];
  readonly downloading: () => boolean;
  readonly server: () => ServerSnapshot | undefined;
  readonly staged: () => StagedBuild | undefined;
  readonly installStaged: (staged: StagedBuild, openOptions: readonly string[]) => void;
  readonly updates: () => Awaited<ReturnType<typeof registerUpdates>> | undefined;
}

export interface RelaunchWatch {
  start(): void;
  setUnsaved(window: BrowserWindow, unsaved: boolean): void;
  unsaved(): boolean;
  forget(window: BrowserWindow): void;
  staysOpen(): boolean;
  stop(): void;
}

export function relaunchWatch(ports: RelaunchWatchPorts): RelaunchWatch {
  const unsaved = new WeakMap<BrowserWindow, boolean>();
  let timer: NodeJS.Timeout | undefined;
  let reopen: string | undefined;

  const agentBrowsing = (): boolean => {
    const browsing = ports.browsing();
    const server = ports.server();

    return (
      browsing.length > 0 &&
      (server?.connected !== true ||
        server.rows.some((row) => browsing.includes(row.id) && runWorking(row)))
    );
  };

  const blocker = (ready: boolean): string | undefined => {
    const windows = ports.windows();
    const chatWindows = ports.chatWindows();

    if (!ports.enabled()) return "off";
    if (!ready) return "no_update";
    if (app.isActive()) return "app_active";
    if (windows.some((window) => window.isVisible() || window.isFullScreen())) {
      return "window_visible";
    }
    if (powerMonitor.getSystemIdleState(60) === "locked") return "screen_locked";
    if (windows.some(ports.isCodeWindow)) return "code_window";
    if (chatWindows.length > 1) return "several_windows";
    if (chatWindows.some((window) => unsaved.get(window) ?? true)) return "unsaved_edits";
    if (agentBrowsing()) return "agent_browsing";
    if (ports.downloading()) return "downloading";

    return undefined;
  };

  const relaunch = (): void => {
    const staged = ports.staged();
    const updates = ports.updates();
    const state = updates?.state();

    noteQuietLaunch(ports.notePath, ports.chatWindows()[0]?.getNormalBounds());

    if (staged !== undefined) {
      updates?.log("auto-relaunch", { targetVersion: staged.version, staged: true });
      ports.installStaged(staged, OPEN_HIDDEN);
    } else if (state?.kind === "ready" && updates?.installQuietly() === true) {
      updates.log("auto-relaunch", { targetVersion: state.version, staged: false });
    } else {
      forgetQuietLaunch(ports.notePath);
    }
  };

  return {
    start() {
      if (process.platform !== "darwin" || !app.isPackaged || timer !== undefined) return;
      const check = autoRelaunch({
        blocker: () =>
          blocker(ports.staged() !== undefined || ports.updates()?.state().kind === "ready"),
        relaunch,
        waiting: (why) => ports.updates()?.log("auto-relaunch-waiting", { why }),
      });

      timer = setInterval(check, CHECK_MS);
      timer.unref();
    },
    setUnsaved: (window, has) => void unsaved.set(window, has),
    unsaved: () => ports.windows().some((window) => unsaved.get(window) === true),
    forget: (window) => void unsaved.delete(window),
    staysOpen() {
      const updates = ports.updates();
      const state = updates?.state();

      if (updates?.quittingToInstall() !== true || state?.kind !== "installing") return false;

      if (blocker(true) !== undefined) {
        updates.postpone();
        forgetQuietLaunch(ports.notePath);

        return true;
      }
      reopen = state.version;

      return false;
    },
    stop() {
      clearInterval(timer);
      timer = undefined;
      if (reopen !== undefined) reopenQuietly({ bundle: ports.bundle, version: reopen });
      reopen = undefined;
    },
  };
}
