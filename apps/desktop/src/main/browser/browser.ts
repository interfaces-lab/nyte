import { webContents } from "electron";
import { Value } from "typebox/value";
import type { BrowserWindow, WebContents, WebPreferences } from "electron";
import { browserExcerpt, showBrowserMenu, performBrowserAction } from "./browser-actions.ts";
import type {
  BrowserBridge,
  BrowserDesignChange,
  BrowserEvent,
  BrowserGuest,
  BrowserKey,
  BrowserNavigationAction,
  BrowserShieldChange,
  BrowserShownMessage,
  BrowserSurfaceState,
} from "../../shared/browser-contract.ts";
import { NO_DESIGN, NO_EMULATION, webUrl } from "../../shared/browser-contract.ts";
import { holderKey, ownerPath } from "../../shared/browser-agent.ts";
import type { BrowserHolder, BrowserOwner, HostWindow } from "../../shared/browser-agent.ts";
import type { AgentSurfaces } from "./agent-pages.ts";
import { BrowserDownloads } from "./browser-downloads.ts";
import { GuestSessions } from "./browser-guest-session.ts";
import { changeDesign } from "./browser-design.ts";
import { applyEmulation, emulates } from "./browser-emulation.ts";
import { nextZoomFactor } from "./browser-policy.ts";
import {
  dropHolder,
  followsTabPolicy,
  leaveWindow,
  liveGuest,
  pageAddress,
  reportVisibility,
  surfaceGuest,
  surfaceState,
} from "./browser-surface.ts";
import type { BrowserSurfacesDependencies, Surface, SurfaceRegistry } from "./browser-surface.ts";
import { guardGuest, leaveFullscreen, wireSurface } from "./browser-surface-events.ts";
import { PageDialogs } from "./page-dialogs.ts";

/**
 * How many idle agent pages stay open before the least recently used are closed. An idle page is
 * out of sight, held only by agent sessions, and not in use. The number is a policy choice, not a
 * measurement. Each page costs a renderer of its own, and six held about 128 MB in
 * `bench:memory`.
 */
export const WARM_POOL_LIMIT = 6;

const GUEST_WAIT_MS = 10_000;

const UNBOUND_GUEST_MS = 5000;

/**
 * How long, in milliseconds, a reloaded window has to open its Browser tabs again before their
 * pages close. The window reads its tabs from the server, which may itself be starting up after a
 * restart, so the wait is generous.
 */
export const REOPEN_MS = 30_000;

/** Turns the owner path a renderer sends into a {@link BrowserOwner}. No path means the home owner. */
export function readOwner(path: string | null | undefined): BrowserOwner {
  return path === null || path === undefined ? { kind: "home" } : { kind: "project", path };
}

/** Every page the window renderers host: the Browser tabs' and the agents'. Main owns the list; the renderer mounts each as a `<webview>`. */
export class BrowserSurfaces implements SurfaceRegistry, AgentSurfaces {
  readonly dependencies: BrowserSurfacesDependencies;
  private readonly surfaces = new Map<string, Surface>();
  private readonly byWebContents = new Map<number, Surface>();
  private readonly downloads: BrowserDownloads;
  private readonly guestSessions: GuestSessions;
  private readonly announced = new Map<HostWindow, readonly BrowserGuest[]>();
  private readonly reopening = new Map<
    HostWindow,
    { readonly tabs: Set<string>; readonly timer: ReturnType<typeof setTimeout> }
  >();
  private useClock = 0;
  private nextShared = 1;

  constructor(dependencies: BrowserSurfacesDependencies) {
    this.dependencies = dependencies;
    this.downloads = new BrowserDownloads((surface, event) => this.notify(surface, event));
    this.guestSessions = new GuestSessions({
      dependencies,
      downloads: this.downloads,
      surface: (id) => this.byWebContents.get(id),
      publish: (surface) => this.publish(surface),
    });
    dependencies.history.listen((owner, entries) =>
      dependencies.emit({ kind: "browser_history_changed", owner, entries }),
    );
  }

  emit(event: BrowserEvent): void {
    this.dependencies.emit(event);
  }

  /**
   * Cancels pending reopen timers and removes the pages' handlers from the shared guest session.
   * That session lives as long as the app, so the handlers must come off when the host stops.
   */
  stop(): void {
    for (const window of this.reopening.keys()) this.stopReopening(window);
    this.guestSessions.release();
  }

  blocking(url: string): BrowserSurfaceState["blocking"] {
    return this.guestSessions.blocking(url);
  }

  blockedStyles(url: string): string {
    return this.guestSessions.blockedStyles(url);
  }

  surface(id: string): Surface | undefined {
    return this.surfaces.get(id);
  }

  retain(id: string, holder: BrowserHolder, owner: BrowserOwner = { kind: "home" }): Surface {
    const surface = this.surfaces.get(id) ?? this.create(id, owner);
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
    const state = surfaceState(surface, (url) => this.blocking(url));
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

    if (contents === undefined) return Promise.resolve();

    const go = (): void => {
      if (surface.destroyed || surface.guest !== contents || contents.isDestroyed()) return;
      surface.leave = go;
      void contents.loadURL(url).catch(() => undefined);
    };

    if (this.guestSessions.blockerSettled()) {
      go();

      return Promise.resolve();
    }

    return this.guestSessions.ensureBlocker().then(go, go);
  }

  remember(surface: Surface, url: string): void {
    const page = webUrl(url);

    if (page === undefined || surface.destroyed || !followsTabPolicy(surface)) return;
    surface.visited = page;
    void this.dependencies.history.record(surface.owner, { url: page, at: Date.now() });
  }

  reclaimIdle(): void {
    const idle = [...this.surfaces.values()]
      .filter(
        (surface) =>
          surface.operations === 0 &&
          surface.captures === 0 &&
          !surface.visible &&
          [...surface.holders.values()].every((holder) => holder.kind === "session") &&
          liveGuest(surface)?.isLoading() !== true,
      )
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
    input: { readonly surface: string; readonly url: string; readonly owner?: string | null },
    window: HostWindow,
  ): BrowserSurfaceState {
    const target = webUrl(input.url);

    if (target === undefined) throw new Error("Only web addresses open in the browser panel.");

    const surface = this.retain(input.surface, { kind: "tab", window }, readOwner(input.owner));

    this.reopening.get(window)?.tabs.delete(input.surface);

    surface.home = window;

    if (pageAddress(surface) !== target || surface.error !== undefined) this.load(surface, target);
    this.place(surface);
    const state = surfaceState(surface, (url) => this.blocking(url));
    surface.published = { state, window };

    return state;
  }

  navigate(input: { readonly surface: string; readonly action: BrowserNavigationAction }): void {
    const surface = this.surfaces.get(input.surface);
    const contents = liveGuest(surface);

    if (surface === undefined || contents === undefined) return;
    const action = input.action;

    if (["back", "forward", "reload", "hard-reload"].includes(action)) {
      surface.leave = () => this.navigate(input);
    }

    switch (action) {
      case "back":
        surface.error = undefined;
        contents.navigationHistory.goBack();

        return;
      case "forward":
        surface.error = undefined;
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
      case "trust-certificate": {
        const host = surface.untrustedHost;

        if (host === undefined) return;
        surface.guestSession.trustedCertificateHosts.add(host);
        surface.untrustedHost = undefined;
        surface.error = undefined;
        contents.reload();

        return;
      }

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

  async menu(
    input: Parameters<BrowserBridge["menu"]>[0],
    window: HostWindow,
  ): ReturnType<BrowserBridge["menu"]> {
    const surface = this.surfaces.get(input.surface);

    return showBrowserMenu({
      window: this.dependencies.window(window),
      hasPage: (liveGuest(surface)?.getURL() ?? "") !== "",
      hasConsole: (surface?.consoleLines.length ?? 0) > 0,
      owner: surface?.owner ?? readOwner(input.owner),
      input,
    });
  }

  async perform(
    input: Parameters<BrowserBridge["perform"]>[0],
    window: HostWindow,
  ): ReturnType<BrowserBridge["perform"]> {
    const surface = this.surfaces.get(input.surface);
    const owner = surface?.owner ?? readOwner(input.owner);

    if (input.action === "clear-history") {
      await this.dependencies.history.clear(owner);

      for (const other of this.surfaces.values()) {
        const contents = liveGuest(other);

        if (ownerPath(other.owner) !== ownerPath(owner) || contents === undefined) continue;
        contents.navigationHistory.clear();
        other.visited = undefined;
        this.publish(other);
      }

      return;
    }

    return performBrowserAction({
      action: input.action,
      contents: surface?.guest,
      guest: this.guestSessions.shared().session,
      window: this.dependencies.window(window),
    });
  }

  close(input: { readonly surface: string }, window: HostWindow): void {
    const surface = this.surfaces.get(input.surface);

    if (surface !== undefined) this.released(surface, dropHolder(surface, { kind: "tab", window }));
  }

  design(input: { readonly surface: string; readonly change: BrowserDesignChange }): void {
    const surface = this.surfaces.get(input.surface);

    if (surface !== undefined) changeDesign(this, surface, input.change);
  }

  /**
   * Shares a Browser tab with the agents of its folder, under a new name each time so that a name
   * from before the person stopped sharing no longer reaches it.
   */
  share(input: Parameters<BrowserBridge["share"]>[0]): void {
    const surface = this.surfaces.get(input.surface);

    if (surface === undefined || !followsTabPolicy(surface)) return;
    surface.shared = input.shared ? (surface.shared ?? `t${String(this.nextShared++)}`) : undefined;
    this.publish(surface);
  }

  sharedWith(folder: string): readonly Surface[] {
    return [...this.surfaces.values()].filter(
      (surface) => surface.shared !== undefined && ownerPath(surface.owner) === folder,
    );
  }

  async emulate(input: Parameters<BrowserBridge["emulate"]>[0]): Promise<void> {
    const surface = this.surfaces.get(input.surface);
    const contents = liveGuest(surface);

    if (surface === undefined) return;
    surface.emulation = input.emulation;
    this.publish(surface);

    if (contents !== undefined) await applyEmulation(contents, input.emulation);
  }

  excerpt(input: Parameters<BrowserBridge["excerpt"]>[0]): ReturnType<BrowserBridge["excerpt"]> {
    const surface = this.surfaces.get(input.surface);
    const contents = liveGuest(surface);

    if (surface === undefined || contents === undefined) {
      return Promise.reject(new Error("This browser tab is closed"));
    }

    return browserExcerpt(contents, input.part, surface.consoleLines);
  }

  find(input: Parameters<BrowserBridge["find"]>[0]): ReturnType<BrowserBridge["find"]> {
    const surface = this.surfaces.get(input.surface);
    const contents = liveGuest(surface);
    const none = { active: 0, total: 0 };

    if (surface === undefined || contents === undefined) return Promise.resolve(none);
    surface.find?.resolve(none);
    surface.find = undefined;

    if (input.text === "") {
      surface.findText = "";
      contents.stopFindInPage("clearSelection");

      return Promise.resolve(none);
    }

    return new Promise((resolve) => {
      const request = contents.findInPage(input.text, {
        forward: input.direction === "next",
        findNext: input.text !== surface.findText,
        matchCase: false,
      });

      surface.findText = input.text;
      surface.find = { request, resolve };
    });
  }

  cancelDownload(input: { readonly surface: string; readonly id: string }): void {
    this.downloads.cancel(input.id);
  }

  /** Whether a page is still downloading a file. */
  downloading(): boolean {
    return this.downloads.active();
  }

  login(input: Parameters<BrowserBridge["login"]>[0]): void {
    const surface = this.surfaces.get(input.surface);
    const answer = surface?.login;

    if (surface === undefined || answer === undefined) return;
    surface.login = undefined;

    if (input.credentials === undefined) answer();
    else answer(input.credentials.username, input.credentials.password);
  }

  /** Changes the ad blocker's switches; the panel reloads the page so they apply to it. */
  async shield(input: {
    readonly surface: string;
    readonly change: BrowserShieldChange;
  }): Promise<void> {
    const surface = this.surfaces.get(input.surface);
    const url = surface === undefined ? "" : (pageAddress(surface) ?? "");

    await this.dependencies.shield.change(url, input.change);

    for (const each of this.surfaces.values()) this.publish(each);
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
        nodeIntegrationInSubFrames: true,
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

      // oxlint-disable-next-line no-restricted-globals -- genuine reflection: it drops keys the type does not name, such as Electron's disablePopups
      const keys = Reflect.ownKeys(webPreferences);

      for (const key of keys) {
        // oxlint-disable-next-line no-restricted-globals -- as above
        Reflect.deleteProperty(webPreferences, key);
      }
      Object.assign(webPreferences, forced);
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

  /**
   * Lets a closed or crashed window's pages go. Pages that only its Browser tabs held close.
   * Pages still held elsewhere, such as an agent's, move to another open window.
   */
  releaseWindow(window: HostWindow): void {
    this.announced.delete(window);
    this.stopReopening(window);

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

  /**
   * Handles a window whose renderer reloaded. Its `<webview>` guests are gone with the old
   * renderer, but its pages stay assigned to the window so the new renderer can mount them again,
   * agent pages included. A Browser tab that the new renderer doesn't open again within
   * {@linkcode REOPEN_MS} has its page released, as if the window had closed.
   */
  reloadWindow(window: HostWindow): void {
    this.announced.delete(window);
    this.stopReopening(window);
    const tab = holderKey({ kind: "tab", window });
    const tabs = new Set<string>();

    for (const surface of this.surfaces.values()) {
      if (surface.host?.id === window) {
        this.unbind(surface);
        surface.generation += 1;
      }

      if (surface.home === window) {
        surface.home = undefined;
        surface.visible = false;
      }

      if (surface.holders.has(tab)) tabs.add(surface.id);
    }

    if (tabs.size === 0) return;
    const timer = setTimeout(() => {
      this.reopening.delete(window);
      for (const id of tabs) this.release(id, { kind: "tab", window });
    }, REOPEN_MS);

    this.reopening.set(window, { tabs, timer });
  }

  private stopReopening(window: HostWindow): void {
    clearTimeout(this.reopening.get(window)?.timer);
    this.reopening.delete(window);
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

  private create(id: string, owner: BrowserOwner): Surface {
    const surface: Surface = {
      id,
      holders: new Map(),
      consoleLines: [],
      dialogs: new PageDialogs(),
      leave: undefined,
      leaving: false,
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
      blocked: 0,
      owner,
      fullscreen: false,
      windowWasWindowed: false,
      deniedPermissions: new Set(),
      crashes: [],
      popup: undefined,
      find: undefined,
      findText: "",
      paused: false,
      pressed: [],
      login: undefined,
      untrustedHost: undefined,
      visited: undefined,
      design: NO_DESIGN,
      emulation: NO_EMULATION,
      shared: undefined,
      stayed: false,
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

    if (emulates(surface.emulation)) {
      void applyEmulation(contents, surface.emulation).catch(() => undefined);
    }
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

    surface.find?.resolve({ active: 0, total: 0 });
    surface.find = undefined;
    surface.login?.();
    surface.login = undefined;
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

    for (const settle of surface.waiting) settle(undefined);
    this.unbind(surface);
    surface.host = undefined;
    this.announce();
  }
}
