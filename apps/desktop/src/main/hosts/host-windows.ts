import { join } from "node:path";
import { app, BrowserWindow, session } from "electron";
import { fileHostStore } from "@nyte-ai/sdk/connect/node";
import { SHELL_CHANNELS } from "../../shared/bridge-contract.ts";
import { HOSTS_CHANNELS, OPENING_PARAM } from "../../shared/hosts-contract.ts";
import { installProxyCredential } from "../local-proxy.ts";
import type { LocalProxyOptions } from "../local-proxy.ts";
import { broadcast } from "../settings-verbs.ts";
import { registerHostVerbs } from "./host-verbs.ts";
import { startHosts } from "./hosts.ts";
import type { Hosts, ServerRoute } from "./hosts.ts";

export interface HostWindowsPorts {
  /** The address of this machine's pages, once its proxy listens. */
  readonly here: () => string | undefined;
  /** The windows that show Nyte, without Nyte Code's and Settings. */
  readonly appWindows: () => readonly BrowserWindow[];
  readonly front: (windows: readonly BrowserWindow[]) => BrowserWindow | undefined;
  readonly reveal: (window: BrowserWindow) => void;
  readonly create: (url: string) => void;
  /** The window goes to another server's page, and isn't ready until that page says so. */
  readonly leaving: (window: BrowserWindow) => void;
}

export interface HostWindows {
  /** The origin of the server a window shows, and this machine's without a window. */
  readonly findOrigin: (window?: BrowserWindow) => string | undefined;
  readonly showsHere: (window: BrowserWindow) => boolean;
  /** Gives a new window its server: the one its URL names, or its parent's. */
  assign(window: BrowserWindow, origin: string | undefined): void;
  /** The server a URL is of, or else the one the parent window shows. */
  originIn(url: string | undefined, parent: BrowserWindow | undefined): string | undefined;
  mayNavigate(window: BrowserWindow, url: string): boolean;
  loadPage(window: BrowserWindow, page: string, query: Readonly<Record<string, string>>): void;
  load(window: BrowserWindow, url: string | undefined): void;
  settingsOrigin(): string | undefined;
  /** Turns Settings to the server the asking window shows. Says whether that changed the page. */
  turnSettings(from: BrowserWindow | undefined, settings: BrowserWindow | undefined): boolean;
  openNyte(from: BrowserWindow, chat?: string): void;
  start(options: {
    readonly hostsFile: string;
    readonly renderer: LocalProxyOptions["renderer"];
    readonly here: () => ServerRoute;
  }): void;
  stop(): void;
}

function chatUrl(origin: string, chat: string | undefined): string {
  const url = new URL(origin);

  if (chat !== undefined) url.searchParams.set(OPENING_PARAM, chat);

  return url.toString();
}

export function hostWindows(ports: HostWindowsPorts): HostWindows {
  const origins = new WeakMap<BrowserWindow, string>();
  let hosts: Hosts | undefined;
  let unregister: (() => void) | undefined;
  let settingsAt: string | undefined;

  const here = (): string | undefined => URL.parse(ports.here() ?? "")?.origin;

  const findOrigin = (window?: BrowserWindow): string | undefined =>
    (window === undefined ? undefined : origins.get(window)) ?? here();

  const mayNavigate = (window: BrowserWindow, url: string): boolean => {
    const origin = findOrigin(window);

    return origin !== undefined && URL.parse(url)?.origin === origin;
  };

  const show = (window: BrowserWindow, origin: string, chat?: string): void => {
    ports.leaving(window);
    origins.set(window, origin);
    void window.loadURL(chatUrl(origin, chat));
  };

  const removed = async (origin: string): Promise<void> => {
    const back = here();

    for (const window of BrowserWindow.getAllWindows()) {
      if (origins.get(window) !== origin) continue;
      if (back !== undefined && ports.appWindows().includes(window)) show(window, back);
      else window.destroy();
    }
    if (settingsAt === origin) settingsAt = undefined;
    await session.defaultSession.clearStorageData({ origin });
  };

  const loadPage: HostWindows["loadPage"] = (window, page, query) => {
    const url = new URL(page, findOrigin(window));

    url.search = new URLSearchParams(query).toString();
    void window.loadURL(url.toString());
  };

  return {
    findOrigin,
    loadPage,
    settingsOrigin: () => settingsAt ?? here(),
    turnSettings(from, settings) {
      const origin = findOrigin(from);

      if (origin === undefined || origin === (settingsAt ?? here())) return false;
      settingsAt = origin;
      if (settings === undefined) return false;
      origins.set(settings, origin);
      loadPage(settings, "settings.html", {});

      return true;
    },
    mayNavigate,
    showsHere: (window) => findOrigin(window) === here(),
    assign(window, origin) {
      if (origin !== undefined) origins.set(window, origin);
    },
    originIn(url, parent) {
      const origin = URL.parse(url ?? "")?.origin;

      return origin !== undefined && (origin === here() || hosts?.at(origin) !== undefined)
        ? origin
        : findOrigin(parent);
    },
    load(window, url) {
      void window.loadURL(
        url !== undefined && mayNavigate(window, url) ? url : (findOrigin(window) ?? "about:blank"),
      );
    },
    openNyte(from, chat) {
      const origin = findOrigin(from);
      const window = ports.front(
        ports.appWindows().filter((candidate) => findOrigin(candidate) === origin),
      );

      if (window === undefined) {
        if (origin !== undefined) ports.create(chatUrl(origin, chat));

        return;
      }
      ports.reveal(window);
      if (chat !== undefined) window.webContents.send(SHELL_CHANNELS.onNotificationClick, chat);
    },
    start({ hostsFile, renderer, here: route }) {
      const running = startHosts({
        store: fileHostStore(hostsFile),
        portFolder: join(app.getPath("userData"), "host-ports"),
        renderer,
        changed: (list) => broadcast(HOSTS_CHANNELS.onChange, list),
      });

      hosts = running;
      unregister = registerHostVerbs({ hosts, here: route, show, removed });
      installProxyCredential(session.defaultSession.webRequest, () => [
        route().proxy,
        ...running.proxies(),
      ]);
    },
    stop() {
      unregister?.();
      hosts?.stop();
      hosts = undefined;
    },
  };
}
