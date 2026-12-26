import { useSyncExternalStore } from "react";
import type {
  BrowserDesignPick,
  BrowserDownload,
  BrowserEvent,
  BrowserKey,
  BrowserSurfaceState,
} from "../../shared/browser-contract.ts";
import { browserBridge } from "./browser-bridge.ts";
import { browserSurface, openUrl } from "./browser-kind.ts";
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

const CLOSED_PANEL_PAGES = 10;

let views: ReadonlyMap<string, BrowserSurfaceView> = new Map();

let closedPanelPages: readonly string[] = [];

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
      change: (open) => (open.kind === "browser" ? { ...open, url: state.url } : open),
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
  closedPanelPages = closedPanelPages.filter((kept) => kept !== surface);

  if (!views.has(surface)) set(surface, EMPTY);
}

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

export function applyBrowserAgentClosed(
  store: Pick<WorkbenchStore, "dispatch" | "getSnapshot">,
  surface: string,
): void {
  const tab = browserTab(surface, store);

  if (tab !== undefined) store.dispatch(tab.view, { kind: "close", id: tab.id });
}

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

function releaseSurface(surface: string): void {
  closedPanelPages = closedPanelPages.filter((kept) => kept !== surface);
  forgetBrowserSurface(surface);
  void browserBridge()
    ?.close({ surface })
    .catch(() => undefined);
}

export function leaveBrowserSurface(surface: string): void {
  const state = views.get(surface)?.state;

  if (state === undefined || state.agentHolders > 0 || browserTab(surface) === undefined) {
    releaseSurface(surface);

    return;
  }

  closedPanelPages = [...closedPanelPages.filter((kept) => kept !== surface), surface];

  for (const oldest of closedPanelPages.slice(0, -CLOSED_PANEL_PAGES)) releaseSurface(oldest);
}

export function releaseClosedTabs(): void {
  for (const surface of closedPanelPages) {
    if (browserTab(surface) === undefined) releaseSurface(surface);
  }
}

export const subscribeBrowserSurfaces = listeners.subscribe;

export function readBrowserSurface(surface: string): BrowserSurfaceView {
  return views.get(surface) ?? EMPTY;
}

export function useBrowserSurface(surface: string): BrowserSurfaceView {
  return useSyncExternalStore(
    listeners.subscribe,
    () => views.get(surface) ?? EMPTY,
    () => EMPTY,
  );
}
