import { needsYou } from "../shared/needs-you.ts";
import { readSwitch } from "./server-link.ts";
import type { ServerSnapshot } from "./server-link.ts";

export const DOCK_SETTING = "notifications.dock";

export interface DockPlan {
  readonly badge: number;
  readonly bounce: boolean;
  readonly seen: ReadonlySet<string>;
}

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
