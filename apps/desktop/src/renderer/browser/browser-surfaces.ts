import { useSyncExternalStore } from "react";
import type {
  BrowserDesignPick,
  BrowserDownload,
  BrowserEvent,
  BrowserKey,
  BrowserSurfaceState,
} from "../../shared/browser-contract.ts";
import { openUrl } from "../workbench/commands.ts";
import { browserSurface } from "../workbench/model.ts";
import type { WorkbenchTabId, WorkbenchViewKey } from "../workbench/model.ts";
import { workbench } from "../workbench/store.ts";
import type { WorkbenchStore } from "../workbench/store.ts";
import { listenerSet } from "../lib/listener-set.ts";

interface BrowserSurfaceView {
  readonly state: BrowserSurfaceState | undefined;
  readonly downloads: readonly BrowserDownload[];
  readonly finding: boolean;
  readonly login: { readonly host: string; readonly realm: string } | undefined;
}

const EMPTY: BrowserSurfaceView = Object.freeze({
  state: undefined,
  downloads: [],
  finding: false,
  login: undefined,
});

const DOWNLOADS_SHOWN = 5;

let views: ReadonlyMap<string, BrowserSurfaceView> = new Map();

const listeners = listenerSet();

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

  listeners.notify();
}

function set(surface: string, view: BrowserSurfaceView): void {
  publish(new Map(views).set(surface, Object.freeze(view)));
}

function browserTab(
  surface: string,
  store: Pick<WorkbenchStore, "getSnapshot"> = workbench,
): { readonly view: WorkbenchViewKey; readonly id: WorkbenchTabId } | undefined {
  for (const [view, state] of store.getSnapshot().views) {
    const tab = state.tabs.find(
      (candidate) => candidate.kind === "browser" && browserSurface(candidate) === surface,
    );

    if (tab !== undefined) return { view, id: tab.id };
  }

  return undefined;
}

export function applyBrowserEvent(
  event: Extract<
    BrowserEvent,
    {
      kind: "browser_changed" | "browser_download" | "browser_open_tab" | "browser_login_requested";
    }
  >,
): void {
  const current = views.get(event.surface);
  const tab = browserTab(event.surface);

  if (event.kind === "browser_open_tab") {
    if (tab !== undefined) openUrl(tab.view, event.url, !event.background);

    return;
  }

  const held = current ?? EMPTY;
  const owned = current !== undefined || tab !== undefined;

  if (event.kind === "browser_login_requested") {
    if (owned) set(event.surface, { ...held, login: { host: event.host, realm: event.realm } });

    return;
  }

  if (event.kind === "browser_download") {
    if (!owned) return;
    const rest = held.downloads.filter((download) => download.id !== event.download.id);
    set(event.surface, { ...held, downloads: [event.download, ...rest].slice(0, DOWNLOADS_SHOWN) });

    return;
  }

  const state = event.state;

  if (!owned && state.agentHolders === 0) return;
  const login = state.loading ? undefined : held.login;
  set(event.surface, { ...held, state, login });

  if (tab !== undefined && state.url !== "") {
    workbench.dispatch(tab.view, {
      kind: "patch",
      id: tab.id,
      change: { kind: "browser", patch: { url: state.url } },
    });
  }
}

export function dismissDownload(surface: string, id: string): void {
  const current = views.get(surface);

  if (current === undefined) return;
  set(surface, { ...current, downloads: current.downloads.filter((item) => item.id !== id) });
}

export function dismissLogin(surface: string): void {
  const current = views.get(surface);

  if (current?.login !== undefined) set(surface, { ...current, login: undefined });
}

export function setBrowserFinding(surface: string, finding: boolean): void {
  const current = views.get(surface) ?? EMPTY;

  if (current.finding !== finding) set(surface, { ...current, finding });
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

/** Closes the Browser tab on a page its agent closed, in whichever folder's workbench has it. */
export function applyBrowserAgentClosed(
  store: Pick<WorkbenchStore, "dispatch" | "getSnapshot">,
  surface: string,
): void {
  const tab = browserTab(surface, store);

  if (tab !== undefined) store.dispatch(tab.view, { kind: "close", id: tab.id });
}

/** Closes every Browser tab of a folder's workbench, the agents' included. */
export function closeBrowserTabs(
  store: Pick<WorkbenchStore, "dispatch" | "getView">,
  view: WorkbenchViewKey,
): void {
  for (const tab of store.getView(view).tabs) {
    if (tab.kind === "browser") store.dispatch(view, { kind: "close", id: tab.id });
  }
}

export function forgetBrowserSurface(surface: string): void {
  if (!views.has(surface)) return;
  const next = new Map(views);
  next.delete(surface);
  publish(next);
}

export function useBrowserSurfaces(): ReadonlyMap<string, BrowserSurfaceView> {
  return useSyncExternalStore(
    listeners.subscribe,
    () => views,
    () => views,
  );
}

/** The page state, downloads, find bar and sign-in request of one Browser tab's surface. */
export function useBrowserSurface(surface: string): BrowserSurfaceView {
  return useSyncExternalStore(
    listeners.subscribe,
    () => views.get(surface) ?? EMPTY,
    () => EMPTY,
  );
}
