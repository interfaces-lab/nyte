import { app, powerMonitor } from "electron";
import type { BrowserWindow } from "electron";
import { runWorking } from "../server-link.ts";
import type { ServerSnapshot } from "../server-link.ts";
import { autoRelaunch, relaunchBlocker } from "./auto-relaunch.ts";
import type { RelaunchBlocker } from "./auto-relaunch.ts";
import {
  forgetQuietLaunch,
  noteQuietLaunch,
  OPEN_HIDDEN,
  reopenQuietly,
} from "./quiet-relaunch.ts";
import type { StagedBuild } from "./staged-build.ts";
import type { registerUpdates } from "./updates.ts";

const CHECK_MS = 10_000;

/** What the watch reads from the app, and how it installs a staged build. */
export interface RelaunchWatchPorts {
  /** Where the note for the next launch goes. */
  readonly notePath: string;
  /** The installed `Nyte.app`. */
  readonly bundle: string;
  /** The setting Install updates automatically. */
  readonly enabled: () => boolean;
  /** Every window the app has open. */
  readonly windows: () => readonly BrowserWindow[];
  /** The chat windows among them. */
  readonly chatWindows: () => readonly BrowserWindow[];
  readonly isCodeWindow: (window: BrowserWindow) => boolean;
  /** The chats whose agents have a browser page open. */
  readonly browsing: () => readonly string[];
  readonly downloading: () => boolean;
  readonly server: () => ServerSnapshot | undefined;
  readonly staged: () => StagedBuild | undefined;
  readonly installStaged: (staged: StagedBuild, openOptions: readonly string[]) => void;
  /** The feed's updates, once they are set up. */
  readonly updates: () => Awaited<ReturnType<typeof registerUpdates>> | undefined;
}

/** Restarts Nyte into a waiting update while nobody is looking at it. */
export interface RelaunchWatch {
  /** Starts watching. Only an installed copy on macOS restarts on its own. */
  start(): void;
  /** Remembers whether a window's Editor has unsaved text. A window that hasn't said counts as having some. */
  setUnsaved(window: BrowserWindow, unsaved: boolean): void;
  /** Whether a chat window's Editor has unsaved text. `silent` is the answer for one that hasn't said. */
  unsaved(silent: boolean): boolean;
  /** Whether a chat that is working has a browser page open, which goes with its window. */
  agentBrowsing(): boolean;
  /** Forgets what a window said, as its page goes. */
  forget(window: BrowserWindow): void;
  /** Call before the app quits. Returns whether to stay, because the person came back while the update unpacked. */
  staysOpen(): boolean;
  /** Call as the app quits. It arranges for Nyte to open again when the watch is what quit it. */
  stop(): void;
}

/** Creates the watch. It reads the app through `ports` each time it checks. */
export function relaunchWatch(ports: RelaunchWatchPorts): RelaunchWatch {
  const unsaved = new WeakMap<BrowserWindow, boolean>();
  let timer: NodeJS.Timeout | undefined;
  let reopen: string | undefined;

  const hasUnsaved = (silent: boolean): boolean =>
    ports.chatWindows().some((window) => unsaved.get(window) ?? silent);

  const agentBrowsing = (): boolean => {
    const browsing = ports.browsing();
    const server = ports.server();

    return (
      browsing.length > 0 &&
      (server?.connected !== true ||
        server.rows.some((row) => browsing.includes(row.id) && runWorking(row)))
    );
  };

  const blocker = (ready: boolean): RelaunchBlocker | undefined => {
    const windows = ports.windows();

    return relaunchBlocker({
      enabled: ports.enabled(),
      ready,
      active: app.isActive(),
      visible: windows.some((window) => window.isVisible() || window.isFullScreen()),
      locked: powerMonitor.getSystemIdleState(60) === "locked",
      codeWindow: windows.some(ports.isCodeWindow),
      chatWindows: ports.chatWindows().length,
      unsaved: hasUnsaved(true),
      agentBrowsing: agentBrowsing(),
      downloading: ports.downloading(),
    });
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
      const watch = autoRelaunch({
        blocker: () =>
          blocker(ports.staged() !== undefined || ports.updates()?.state().kind === "ready"),
        relaunch,
        waiting: (why) => ports.updates()?.log("auto-relaunch-waiting", { why }),
      });

      timer = setInterval(() => watch.check(), CHECK_MS);
      timer.unref();
    },
    setUnsaved: (window, has) => void unsaved.set(window, has),
    unsaved: hasUnsaved,
    agentBrowsing,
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
