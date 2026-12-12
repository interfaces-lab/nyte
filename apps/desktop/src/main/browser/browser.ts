import { webContents } from "electron";
import { Value } from "typebox/value";
import type { BrowserWindow, WebContents, WebPreferences } from "electron";
import type {
  BrowserDesignChange,
  BrowserEvent,
  BrowserFocusMessage,
  BrowserGuest,
  BrowserKey,
  BrowserNavigationAction,
  BrowserShownMessage,
  BrowserSurfaceState,
} from "../../shared/browser-contract.ts";
import { NO_DESIGN } from "../../shared/browser-contract.ts";
import { holderKey } from "../../shared/browser-agent.ts";
import type { BrowserHolder, HostWindow } from "../../shared/browser-agent.ts";
import type { AgentSurfaces } from "./browser-agent-surface.ts";
import { GuestSessions } from "./browser-guest-session.ts";
import { changeDesign } from "./browser-design.ts";
import { nextZoomFactor, webUrl } from "./browser-policy.ts";
import { createSurfaceRuntime } from "./browser-runtime.ts";
import {
  dropHolder,
  dropWindowHolders,
  leaveWindow,
  liveGuest,
  pageAddress,
  reportVisibility,
  surfaceGuest,
  surfaceState,
} from "./browser-surface.ts";
import type { BrowserSurfacesDependencies, Surface, SurfaceRegistry } from "./browser-surface.ts";
import { guardGuest, leaveFullscreen, wireSurface } from "./browser-surface-events.ts";

const WARM_POOL_LIMIT = 6;

const GUEST_WAIT_MS = 10_000;

const UNBOUND_GUEST_MS = 5000;

function reclaimable(surface: Surface): boolean {
  return (
    surface.operations === 0 &&
    surface.captures === 0 &&
    !surface.visible &&
    [...surface.holders.values()].every((holder) => holder.kind === "session") &&
    liveGuest(surface)?.isLoading() !== true
  );
}

function pinPreferences(preferences: WebPreferences, forced: WebPreferences): void {
  // oxlint-disable-next-line no-restricted-globals -- genuine reflection: it drops keys the type does not name, such as Electron's disablePopups
  for (const key of Reflect.ownKeys(preferences)) Reflect.deleteProperty(preferences, key);
  Object.assign(preferences, forced);
}

/** Every page the window renderers host: the Browser tabs' and the agents'. Main owns the list; the renderer mounts each as a `<webview>`. */
export class BrowserSurfaces implements SurfaceRegistry, AgentSurfaces {
  readonly dependencies: BrowserSurfacesDependencies;
  private readonly surfaces = new Map<string, Surface>();
  private readonly byWebContents = new Map<number, Surface>();
  private readonly guestSessions: GuestSessions;
  private readonly chromeFocus = new Map<HostWindow, string>();
  private readonly announced = new Map<HostWindow, readonly BrowserGuest[]>();
  private useClock = 0;

  constructor(dependencies: BrowserSurfacesDependencies) {
    this.dependencies = dependencies;
    this.guestSessions = new GuestSessions({
      dependencies,
      surface: (id) => this.byWebContents.get(id),
      publish: (surface) => this.publish(surface),
    });
  }

  emit(event: BrowserEvent): void {
    this.dependencies.emit(event);
  }

  surface(id: string): Surface | undefined {
    return this.surfaces.get(id);
  }

  retain(id: string, holder: BrowserHolder): Surface {
    const surface = this.surfaces.get(id) ?? this.create(id);
    surface.holders.set(holderKey(holder), holder);

    return surface;
  }

  release(id: string, holder: BrowserHolder): void {
    const surface = this.surfaces.get(id);

    if (surface !== undefined) this.released(surface, dropHolder(surface, holder));
  }

  place(surface: Surface): void {
    this.rehost(surface, undefined);
  }

  private rehost(surface: Surface, away: HostWindow | undefined): void {
    if (surface.destroyed) return;
    const current = surface.host;

    const kept =
      surface.home === undefined && current !== undefined && !current.window.isDestroyed();

    const window = this.dependencies.window(surface.home);

    const found =
      window === undefined || window.isDestroyed() || window.webContents.id === away
        ? undefined
        : { id: window.webContents.id, window };

    const wanted = kept ? current : found;

    if (wanted?.id !== current?.id) {
      this.unbind(surface);
      surface.host = wanted;

      if (current !== undefined) surface.generation += 1;
    }

    this.announce();
  }

  guest(surface: Surface, signal?: AbortSignal): Promise<WebContents | undefined> {
    const bound = liveGuest(surface);

    if (bound !== undefined) return Promise.resolve(bound);

    if (surface.destroyed || signal?.aborted) return Promise.resolve(undefined);

    return new Promise((resolve) => {
      const settle = (guest: WebContents | undefined): void => {
        clearTimeout(timer);
        surface.waiting.delete(settle);
        signal?.removeEventListener("abort", abort);
        resolve(guest);
      };

      const abort = (): void => settle(undefined);
      const timer = setTimeout(abort, GUEST_WAIT_MS);

      surface.waiting.add(settle);
      signal?.addEventListener("abort", abort, { once: true });
    });
  }

  publish(surface: Surface): void {
    if (surface.destroyed) return;
    const state = surfaceState(surface);
    const published = surface.published;

    if (
      published !== undefined &&
      published.window === surface.home &&
      Value.Equal(published.state, state)
    ) {
      return;
    }
    surface.published = { state, window: surface.home };
    this.notify(surface, { kind: "browser_changed", surface: surface.id, state });
  }

  notify(surface: Surface, event: BrowserEvent): void {
    this.dependencies.emit(event, surface.home);
  }

  load(surface: Surface, url: string): void {
    void this.navigateTo(surface, url);
  }

  private navigateTo(surface: Surface, url: string): Promise<void> {
    surface.error = undefined;
    surface.address = url;
    const contents = surface.guest;

    if (contents === undefined || surface.destroyed || contents.isDestroyed()) {
      return Promise.resolve();
    }

    void contents.loadURL(url).catch(() => undefined);

    return Promise.resolve();
  }

  reclaimIdle(): void {
    const idle = [...this.surfaces.values()]
      .filter(reclaimable)
      .sort((a, b) => a.lastUse - b.lastUse);

    for (const surface of idle.slice(0, Math.max(0, idle.length - WARM_POOL_LIMIT))) {
      this.destroy(surface);
    }
  }

  touch(surface: Surface): void {
    surface.lastUse = ++this.useClock;
  }

  forwardKey(surface: Surface, contents: WebContents, key: BrowserKey): void {
    if (surface.destroyed || surface.home === undefined) return;
    this.dependencies.forwardKey({ surface: surface.id, window: surface.home, contents, key });
  }

  open(
    input: { readonly surface: string; readonly url: string },
    window: HostWindow,
  ): BrowserSurfaceState {
    const target = webUrl(input.url);

    if (target === undefined) throw new Error("Only web addresses open in the browser panel.");

    const surface = this.retain(input.surface, { kind: "tab", window });

    surface.home = window;

    if (pageAddress(surface) !== target || surface.error !== undefined) this.load(surface, target);
    this.place(surface);
    const state = surfaceState(surface);
    surface.published = { state, window };

    return state;
  }

  navigate(input: { readonly surface: string; readonly action: BrowserNavigationAction }): void {
    const surface = this.surfaces.get(input.surface);
    const contents = liveGuest(surface);

    if (surface === undefined || contents === undefined) return;
    const action = input.action;

    switch (action) {
      case "back":
        contents.navigationHistory.goBack();

        return;
      case "forward":
        contents.navigationHistory.goForward();

        return;
      case "reload":
        surface.error = undefined;
        contents.reload();

        return;
      case "hard-reload":
        surface.error = undefined;
        contents.reloadIgnoringCache();

        return;
      case "stop":
        contents.stop();

        return;
      case "zoom-in":
      case "zoom-out":
        surface.zoom = nextZoomFactor(
          contents.getZoomFactor(),
          action === "zoom-in" ? "in" : "out",
        );
        contents.setZoomFactor(surface.zoom);

        return;
      case "zoom-reset":
        surface.zoom = 1;
        contents.setZoomFactor(1);

        return;
      case "toggle-devtools":
        if (contents.isDevToolsOpened()) contents.closeDevTools();
        else contents.openDevTools({ mode: "detach" });

        return;

      default: {
        const _exhaustive: never = action;

        return _exhaustive;
      }
    }
  }

  close(input: { readonly surface: string }, window: HostWindow): void {
    const surface = this.surfaces.get(input.surface);

    if (surface !== undefined) this.released(surface, dropWindowHolders(surface, window));
  }

  design(input: { readonly surface: string; readonly change: BrowserDesignChange }): void {
    const surface = this.surfaces.get(input.surface);

    if (surface !== undefined) changeDesign(this, surface, input.change);
  }

  guests(window: HostWindow): readonly BrowserGuest[] {
    for (const surface of this.surfaces.values()) {
      if (surface.host === undefined) this.place(surface);
    }

    const guests = [...this.surfaces.values()].flatMap((surface) =>
      surface.host?.id === window ? [surfaceGuest(surface)] : [],
    );

    this.announced.set(window, guests);

    return guests;
  }

  attach(
    input: {
      readonly surface: string;
      readonly webContentsId: number;
      readonly generation: number;
    },
    window: HostWindow,
  ): void {
    const surface = this.surfaces.get(input.surface);
    const contents = webContents.fromId(input.webContentsId);

    const ours =
      surface !== undefined &&
      contents !== undefined &&
      !contents.isDestroyed() &&
      contents.getType() === "webview" &&
      contents.hostWebContents?.id === window &&
      contents.session === surface.guestSession.session &&
      surface.host?.id === window &&
      surface.generation === input.generation;

    if (ours && surface.guest === contents) return;

    const free = ours && liveGuest(surface) === undefined && !this.byWebContents.has(contents.id);

    if (!free) throw new Error("This page can't attach to that browser tab.");
    this.bind(surface, contents);
  }

  setShown(message: BrowserShownMessage, window: HostWindow): void {
    const surface = this.surfaces.get(message.surface);

    if (surface === undefined) return;
    const shown = reportVisibility(surface, window, message.visible);

    if (shown !== "moved") return;
    this.place(surface);
    this.publish(surface);
  }

  hostGuests(window: BrowserWindow): void {
    window.webContents.on("will-attach-webview", (event, webPreferences, params) => {
      const partition = params.partition;

      if (
        params.src !== "about:blank" ||
        partition === undefined ||
        !this.guestSessions.hosts(partition)
      ) {
        event.preventDefault();

        return;
      }

      const forced = {
        partition,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        nodeIntegrationInSubFrames: false,
        nodeIntegrationInWorker: false,
        webSecurity: true,
        allowRunningInsecureContent: false,
        experimentalFeatures: false,
        webviewTag: false,
        plugins: false,
        spellcheck: false,
        zoomFactor: 1,
        focusOnNavigation: false,
        disableHtmlFullscreenWindowResize: true,
      } satisfies WebPreferences;

      pinPreferences(webPreferences, forced);
    });
    window.webContents.on("did-attach-webview", (_event, contents) => {
      guardGuest(contents);
      setTimeout(() => this.closeUnbound(contents, window), UNBOUND_GUEST_MS);
    });
  }

  /** Re-applies each hosted page's own zoom after the window's zoom changed, which resets its guests. */
  windowZoomed(window: BrowserWindow): void {
    for (const surface of this.surfaces.values()) {
      if (surface.host?.window === window) liveGuest(surface)?.setZoomFactor(surface.zoom);
    }
  }

  setFocus(message: BrowserFocusMessage, window: HostWindow): void {
    if (!message.focused) {
      if (this.chromeFocus.get(window) === message.surface) this.chromeFocus.delete(window);

      return;
    }

    this.chromeFocus.set(window, message.surface);
    const host = this.dependencies.window(window);

    if (host !== undefined && !host.isDestroyed() && !host.webContents.isFocused()) {
      host.webContents.focus();
    }
  }

  focused(window: HostWindow | undefined): string | undefined {
    const focusedContents = webContents.getFocusedWebContents();

    for (const surface of this.surfaces.values()) {
      const contents = liveGuest(surface);
      const host = surface.host;

      if (contents === undefined || host === undefined) continue;

      if (focusedContents !== null && contents.devToolsWebContents === focusedContents) {
        return surface.id;
      }

      const hosted = window === undefined ? host.window.isFocused() : host.id === window;

      if (hosted && contents.focusedFrame !== null) return surface.id;
    }

    return window === undefined ? undefined : this.chromeFocus.get(window);
  }

  releaseWindow(window: HostWindow): void {
    this.chromeFocus.delete(window);
    this.announced.delete(window);

    for (const surface of this.surfaces.values()) {
      if (surface.host?.id === window) {
        this.unbind(surface);
        surface.host = undefined;
      }

      if (leaveWindow(surface, window) === "unheld") this.destroy(surface);
    }

    for (const surface of this.surfaces.values()) {
      if (surface.host === undefined) this.rehost(surface, window);
    }

    this.reclaimIdle();
    this.announce();
  }

  private closeUnbound(contents: WebContents, window: BrowserWindow): void {
    if (contents.isDestroyed() || this.byWebContents.has(contents.id)) return;
    contents.close();

    if (window.isDestroyed()) return;
    const id = window.webContents.id;

    for (const surface of this.surfaces.values()) {
      if (surface.host?.id === id && surface.guest === undefined) surface.generation += 1;
    }

    this.announce();
  }

  private released(surface: Surface, held: ReturnType<typeof dropHolder>): void {
    if (held === "absent") return;

    if (held === "unheld") {
      this.destroy(surface);

      return;
    }

    this.place(surface);
    this.reclaimIdle();
  }

  private create(id: string): Surface {
    const surface: Surface = {
      id,
      holders: new Map(),
      runtime: createSurfaceRuntime(),
      guestSession: this.guestSessions.shared(),
      guest: undefined,
      waiting: new Set(),
      generation: 0,
      address: undefined,
      zoom: 1,
      visible: false,
      home: undefined,
      host: undefined,
      destroyed: false,
      operations: 0,
      captures: 0,
      lastUse: ++this.useClock,
      error: undefined,
      fullscreen: false,
      windowWasWindowed: false,
      deniedPermissions: new Set(),
      crashes: [],
      popup: undefined,
      paused: false,
      pressed: [],
      design: NO_DESIGN,
      published: undefined,
    };

    this.surfaces.set(id, surface);

    return surface;
  }

  private bind(surface: Surface, contents: WebContents): void {
    surface.guest = contents;
    this.byWebContents.set(contents.id, surface);
    wireSurface(this, surface, contents);
    contents.once("destroyed", () => {
      if (surface.guest !== contents) return;
      this.unbind(surface);

      if (surface.destroyed || surface.host === undefined) return;
      surface.generation += 1;
      this.announce();
    });
    contents.setBackgroundThrottling(surface.operations === 0);

    if (surface.zoom !== 1) contents.setZoomFactor(surface.zoom);
    const address = surface.address;
    const started = address === undefined ? Promise.resolve() : this.navigateTo(surface, address);

    void started.then(() => {
      if (surface.guest !== contents) return;

      for (const settle of surface.waiting) settle(contents);
      this.publish(surface);
    });
  }

  private unbind(surface: Surface): void {
    const contents = surface.guest;

    if (contents === undefined) return;
    surface.guest = undefined;

    for (const [id, bound] of this.byWebContents) {
      if (bound === surface) this.byWebContents.delete(id);
    }

    surface.paused = false;

    if (surface.popup !== undefined && !surface.popup.isDestroyed()) surface.popup.close();
    surface.popup = undefined;
    leaveFullscreen(surface);

    if (!contents.isDestroyed()) contents.close();
    this.publish(surface);
  }

  private announce(): void {
    const lists = new Map<HostWindow, BrowserGuest[]>(
      [...this.announced.keys()].map((window) => [window, []]),
    );

    for (const surface of this.surfaces.values()) {
      const host = surface.host;

      if (host === undefined) continue;
      lists.set(host.id, [...(lists.get(host.id) ?? []), surfaceGuest(surface)]);
    }

    for (const [window, guests] of lists) {
      const announced = this.announced.get(window);

      if (announced !== undefined && Value.Equal(announced, guests)) continue;
      this.announced.set(window, guests);
      this.dependencies.emit({ kind: "browser_guests", guests }, window);
    }
  }

  private destroy(surface: Surface): void {
    if (surface.destroyed) return;
    surface.destroyed = true;
    this.surfaces.delete(surface.id);

    for (const [window, id] of this.chromeFocus) {
      if (id === surface.id) this.chromeFocus.delete(window);
    }

    for (const settle of surface.waiting) settle(undefined);
    this.unbind(surface);
    surface.host = undefined;
    this.announce();
  }
}
