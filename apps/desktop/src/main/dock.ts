import { needsYou } from "../shared/needs-you.ts";
import { readSwitch } from "./server-link.ts";
import type { ServerSnapshot } from "./server-link.ts";

/** The server's switch for the Dock badge and bounce; the old app's `desktop.dockBadge`. */
export const DOCK_SETTING = "notifications.dock";

export interface DockPlan {
  readonly badge: number;
  readonly bounce: boolean;
  readonly seen: ReadonlySet<string>;
}

/**
 * What the Dock shows: the number of chats that need the person, and a bounce when a question,
 * secret or approval arrives that wasn't there before. The first plan after connecting (`seen`
 * undefined) never bounces, so what already waited at launch says nothing.
 */
export function planDock(
  snapshot: ServerSnapshot,
  seen: ReadonlySet<string> | undefined,
): DockPlan {
  const asks = new Set(
    snapshot.records.flatMap((record) => (record.state === "blocked" ? [record.id] : [])),
  );
  const on = snapshot.connected && readSwitch(snapshot.settings, DOCK_SETTING, true);

  return {
    badge: on ? needsYou(snapshot.records).size : 0,
    bounce: on && seen !== undefined && [...asks].some((id) => !seen.has(id)),
    seen: asks,
  };
}
