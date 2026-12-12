import { useSyncExternalStore } from "react";
import type {
  BrowserDesignPick,
  BrowserEvent,
  BrowserKey,
  BrowserSurfaceState,
} from "../../shared/browser-contract.ts";
import { openUrl } from "../workbench/commands.ts";
import { browserSurface } from "../workbench/model.ts";
import type { WorkbenchTabId, WorkbenchViewKey } from "../workbench/model.ts";
import { workbench } from "../workbench/store.ts";
import type { WorkbenchStore } from "../workbench/store.ts";

interface BrowserSurfaceView {
  readonly state: BrowserSurfaceState | undefined;
}

const EMPTY: BrowserSurfaceView = Object.freeze({ state: undefined });

let views: ReadonlyMap<string, BrowserSurfaceView> = new Map();

const listeners = new Set<() => void>();

export function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

function surfaceListeners<T>() {
  const bySurface = new Map<string, (value: T) => void>();

  return {
    on: (surface: string, listener: (value: T) => void): (() => void) => {
      bySurface.set(surface, listener);

      return () => {
        if (bySurface.get(surface) === listener) bySurface.delete(surface);
      };
    },
    emit: (surface: string, value: T): void => bySurface.get(surface)?.(value),
  };
}

const keyListeners = surfaceListeners<BrowserKey>();

const pickListeners = surfaceListeners<BrowserDesignPick>();

function publish(next: ReadonlyMap<string, BrowserSurfaceView>): void {
  views = next;

  for (const listener of listeners) listener();
}

function set(surface: string, view: BrowserSurfaceView): void {
  publish(new Map(views).set(surface, Object.freeze(view)));
}

function browserTab(
  surface: string,
): { readonly view: WorkbenchViewKey; readonly id: WorkbenchTabId } | undefined {
  for (const [view, state] of workbench.getSnapshot().views) {
    const tab = state.tabs.find(
      (candidate) => candidate.kind === "browser" && browserSurface(candidate) === surface,
    );

    if (tab !== undefined) return { view, id: tab.id };
  }

  return undefined;
}

export function applyBrowserEvent(
  event: Extract<BrowserEvent, { kind: "browser_changed" | "browser_open_tab" }>,
): void {
  const current = views.get(event.surface);
  const tab = browserTab(event.surface);

  if (event.kind === "browser_open_tab") {
    if (tab !== undefined) openUrl(tab.view, event.url, !event.background);

    return;
  }

  const held = current ?? EMPTY;
  const owned = current !== undefined || tab !== undefined;
  const state = event.state;

  if (!owned && state.agentHolders === 0) return;
  set(event.surface, { ...held, state });

  if (tab !== undefined && state.url !== "") {
    workbench.dispatch(tab.view, {
      kind: "patch",
      id: tab.id,
      change: { kind: "browser", patch: { url: state.url } },
    });
  }
}

export const onBrowserKey = keyListeners.on;

export function applyBrowserKey(event: Extract<BrowserEvent, { kind: "browser_key" }>): void {
  keyListeners.emit(event.surface, event.key);
}

export const onBrowserPick = pickListeners.on;

export function applyBrowserPick(
  event: Extract<BrowserEvent, { kind: "browser_design_pick" }>,
): void {
  pickListeners.emit(event.surface, event.pick);
}

export function claimBrowserSurface(surface: string): void {
  if (!views.has(surface)) set(surface, EMPTY);
}

/**
 * Opens a Browser tab on a page a chat's agent opened, the old `browser_agent_opened`. It opens
 * in the background beside the tab shown; a closed workbench, which shows no tabs, opens on it.
 */
export function applyBrowserAgentOpened(
  store: Pick<WorkbenchStore, "dispatch" | "getView">,
  view: WorkbenchViewKey,
  event: Extract<BrowserEvent, { kind: "browser_agent_opened" }>,
): void {
  store.dispatch(view, {
    kind: "open",
    tab: { id: crypto.randomUUID(), kind: "browser", url: event.url, surface: event.surface },
    activate: !store.getView(view).expanded,
  });
}

export function forgetBrowserSurface(surface: string): void {
  if (!views.has(surface)) return;
  const next = new Map(views);
  next.delete(surface);
  publish(next);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);

  return () => listeners.delete(listener);
}

export function useBrowserSurface(surface: string): BrowserSurfaceView {
  return useSyncExternalStore(
    subscribe,
    () => views.get(surface) ?? EMPTY,
    () => EMPTY,
  );
}
