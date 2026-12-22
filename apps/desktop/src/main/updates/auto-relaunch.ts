/** Why Nyte isn't restarting into an update on its own right now. */
export type RelaunchBlocker =
  | "off"
  | "no_update"
  | "app_active"
  | "window_visible"
  | "screen_locked"
  | "code_window"
  | "several_windows"
  | "unsaved_edits"
  | "agent_browsing"
  | "downloading";

/** What a restart would interrupt or lose, as the app reads it now. */
export interface RelaunchProbe {
  /** The setting Install updates automatically. */
  readonly enabled: boolean;
  /** An update is downloaded, or a local build is staged. */
  readonly ready: boolean;
  /** Nyte is the frontmost app. */
  readonly active: boolean;
  /** A window can be seen, or is in full screen on another Space. */
  readonly visible: boolean;
  /** A locked screen hides every window, so it says nothing about whether the person is done. */
  readonly locked: boolean;
  /** A Nyte Code window is open; its shells stop when the app quits. */
  readonly codeWindow: boolean;
  /** How many chat windows are open. Every one past the first has a layout only it holds. */
  readonly chatWindows: number;
  /** A window has unsaved text in its Editor, or hasn't said that it has none. */
  readonly unsaved: boolean;
  /** A chat that is working has a browser page open. */
  readonly agentBrowsing: boolean;
  readonly downloading: boolean;
}

/** The first reason not to restart now, or `undefined` when a restart loses nothing. */
export function relaunchBlocker(probe: RelaunchProbe): RelaunchBlocker | undefined {
  if (!probe.enabled) return "off";
  if (!probe.ready) return "no_update";
  if (probe.active) return "app_active";
  if (probe.visible) return "window_visible";
  if (probe.locked) return "screen_locked";
  if (probe.codeWindow) return "code_window";
  if (probe.chatWindows > 1) return "several_windows";
  if (probe.unsaved) return "unsaved_edits";
  if (probe.agentBrowsing) return "agent_browsing";
  if (probe.downloading) return "downloading";

  return undefined;
}

/** How long nothing must stand in the way before Nyte restarts. */
export const SETTLE_MS = 60_000;

/** How long to wait after an attempt that didn't end in a restart. */
export const RETRY_MS = 60 * 60_000;

/**
 * Restarts into a waiting update once nothing has stood in the way for {@link SETTLE_MS}. Call
 * `check` every few seconds. `waiting` hears each new reason for not restarting, once.
 */
export function autoRelaunch(ports: {
  readonly blocker: () => RelaunchBlocker | undefined;
  readonly relaunch: () => void;
  readonly waiting: (blocker: RelaunchBlocker) => void;
  readonly now?: () => number;
}): { check(): void } {
  const now = ports.now ?? Date.now;
  let clearSince: number | undefined;
  let last: RelaunchBlocker | undefined;
  let notBefore = 0;

  return {
    check() {
      const blocker = ports.blocker();

      if (blocker !== undefined) {
        clearSince = undefined;
        if (blocker !== last) ports.waiting(blocker);
        last = blocker;

        return;
      }
      last = undefined;
      const at = now();

      clearSince ??= at;
      if (at - clearSince < SETTLE_MS || at < notBefore) return;
      notBefore = at + RETRY_MS;
      clearSince = undefined;
      ports.relaunch();
    },
  };
}
