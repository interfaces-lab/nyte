import type { PowerSaveBlocker } from "electron";
import { readSwitch, runWorking } from "./server-link.ts";
import type { ServerSnapshot } from "./server-link.ts";

/** The server's switch for it; the old app's `desktop.keepAwake`. */
export const KEEP_AWAKE_SETTING = "agents.keep_awake";

/**
 * Whether the Mac should stay awake: the owner turned it on and a run is working. It only holds off
 * idle sleep (`prevent-app-suspension`), so a sleep the owner asks for, or a closed lid, still
 * happens, and the server pauses the runs then as `agents.pause_on_sleep` says.
 */
export function shouldKeepAwake(snapshot: ServerSnapshot): boolean {
  return (
    snapshot.connected &&
    readSwitch(snapshot.settings, KEEP_AWAKE_SETTING, false) &&
    snapshot.rows.some(runWorking)
  );
}

type Blocker = Pick<PowerSaveBlocker, "start" | "stop">;

/** Holds a power save blocker while `shouldKeepAwake` says so; `close` lets it go. */
export function holdAwake(blocker: Blocker) {
  let awakeBlocker: number | undefined;
  let awake = false;
  let closing = false;

  const keepAwake = (next: boolean): void => {
    if (next) {
      awakeBlocker ??= blocker.start("prevent-app-suspension");

      return;
    }

    if (awakeBlocker === undefined) return;
    blocker.stop(awakeBlocker);
    awakeBlocker = undefined;
  };

  const update = (snapshot: ServerSnapshot): void => {
    const next = !closing && shouldKeepAwake(snapshot);

    if (next === awake) return;
    awake = next;
    keepAwake(next);
  };

  return {
    update,
    awake: (): boolean => awake,
    close(): void {
      closing = true;
      awake = false;
      keepAwake(false);
    },
  };
}
