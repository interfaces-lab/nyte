import type { IdChat } from "@nyte-ai/sdk/server";
import { useSyncExternalStore } from "react";
import { listenerSet } from "../../lib/listener-set.ts";

export type TrayView =
  | { readonly kind: "closed" }
  | { readonly kind: "agents"; readonly openedOver: readonly string[] }
  | { readonly kind: "terminals"; readonly openedOver: readonly string[] }
  | { readonly kind: "job"; readonly job: string };

export type TrayAction =
  | { readonly kind: "tray"; readonly parent: IdChat; readonly view: TrayView }
  | { readonly kind: "clear"; readonly parent: IdChat; readonly tasks: readonly string[] };

export interface Trays {
  readonly views: ReadonlyMap<IdChat, TrayView>;
  readonly cleared: ReadonlyMap<IdChat, ReadonlySet<string>>;
}

export const CLOSED_TRAY: TrayView = { kind: "closed" };

export const NONE_CLEARED: ReadonlySet<string> = new Set();

export function reduceTrays(trays: Trays, action: TrayAction): Trays {
  if (action.kind === "clear") {
    const cleared = new Map(trays.cleared);
    cleared.set(action.parent, new Set([...(cleared.get(action.parent) ?? []), ...action.tasks]));

    return { ...trays, cleared };
  }

  const views = new Map(trays.views);

  if (action.view.kind === "closed") views.delete(action.parent);
  else views.set(action.parent, action.view);

  return { ...trays, views };
}

/** The kept view while what it shows is still listed: a list opened over agents or jobs that have all been cleared closes, and so does a cleared job's output. */
export function showTray(
  view: TrayView,
  listed: { readonly agents: readonly string[]; readonly terminals: readonly string[] },
): TrayView {
  if (view.kind === "agents") {
    return view.openedOver.some((id) => listed.agents.includes(id)) ? view : CLOSED_TRAY;
  }

  if (view.kind === "terminals") {
    return view.openedOver.some((id) => listed.terminals.includes(id)) ? view : CLOSED_TRAY;
  }

  if (view.kind === "job") return listed.terminals.includes(view.job) ? view : CLOSED_TRAY;

  return view;
}

let trays: Trays = { views: new Map(), cleared: new Map() };

const listeners = listenerSet();

/** The window's trays, kept per chat so they outlast the chat's screen when its tab is switched away. */
export const chatTrays = {
  act(action: TrayAction): void {
    trays = reduceTrays(trays, action);
    listeners.notify();
  },
};

export function useChatTrays<T>(select: (snapshot: Trays) => T): T {
  return useSyncExternalStore(listeners.subscribe, () => select(trays));
}
