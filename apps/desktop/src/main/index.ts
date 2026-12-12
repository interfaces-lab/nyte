import { existsSync } from "node:fs";
import { homedir, release } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { app, BrowserWindow, Menu, nativeTheme, screen, session, shell } from "electron";
import { SHELL_CHANNELS } from "../shared/bridge-contract.ts";
import type {
  ShellAppInfo,
  ShellMenuCommand,
  ShellUpdateStatus,
} from "../shared/bridge-contract.ts";
import { buildApplicationMenu } from "./app-menu.ts";
import { startBrowserService } from "./browser-service.ts";
import type { BrowserServiceHandle } from "./browser-service.ts";
import { startBrowserHost } from "./browser/browser-host.ts";
import type { BrowserHost } from "./browser/browser-host.ts";
import { installProxyCredential, startLocalProxy } from "./local-proxy.ts";
import type { LocalProxyHandle } from "./local-proxy.ts";
import { registerOsVerbs, safeExternalUrl } from "./os-verbs.ts";
import { macOSTrafficLightPosition } from "./traffic-lights.ts";
import { macOSWindowChrome, windowBackgroundColor } from "./window-chrome.ts";

const nyteHome =
  process.env["NYTE_HOME"] ?? join(homedir(), app.isPackaged ? ".nyte" : ".nyte-dev");
const preloadPath = join(import.meta.dirname, "../preload/index.cjs");
const rawRendererDist = process.env["NYTE_RENDERER_DIST"];
const explicitRendererDist =
  rawRendererDist !== undefined && rawRendererDist.trim() !== "" ? rawRendererDist : undefined;
const rendererDistPath = explicitRendererDist ?? resolve(import.meta.dirname, "../renderer");
const rendererHtmlPath = join(rendererDistPath, "index.html");
const rendererHtmlUrl = pathToFileURL(rendererHtmlPath);

const MIN_WIDTH = 500;
const MIN_HEIGHT = 520;
const REVEAL_SAFETY_MS = 350;

const windowPresenters = new WeakMap<BrowserWindow, () => void>();

let unregisterOsVerbs: (() => void) | undefined;
let browserService: BrowserServiceHandle | undefined;
let browserHost: BrowserHost | undefined;
let localProxy: LocalProxyHandle | undefined;

const earlyProxy: Promise<LocalProxyHandle | undefined> =
  process.env["NYTE_RENDERER_URL"] === undefined
    ? startLocalProxy({
        socketPath: join(nyteHome, "server", "nyte.sock"),
        rendererDist: explicitRendererDist,
      })
    : Promise.resolve(undefined);

function placeWindowButtons(window: BrowserWindow): void {
  if (process.platform !== "darwin" || window.isDestroyed()) return;
  window.setWindowButtonPosition(macOSTrafficLightPosition(window.webContents.getZoomFactor()));
}

function sendFullscreen(window: BrowserWindow): void {
  if (window.isDestroyed()) return;
  window.webContents.send(SHELL_CHANNELS.onFullscreenChange, window.isFullScreen());
}

function sendZoom(window: BrowserWindow, factor: number): void {
  if (window.isDestroyed()) return;
  window.webContents.send(SHELL_CHANNELS.onZoomChange, factor);
}

function openExternalLink(url: string): void {
  void Promise.try(() => shell.openExternal(safeExternalUrl(url))).catch(() => undefined);
}

function navigationAllowed(url: string): boolean {
  const configuredUrl = process.env["NYTE_RENDERER_URL"];

  try {
    const parsed = new URL(url);

    if (configuredUrl !== undefined) {
      return parsed.origin === new URL(configuredUrl).origin;
    }

    if (localProxy !== undefined) {
      return parsed.origin === localProxy.origin;
    }

    return parsed.protocol === "file:" && parsed.pathname === rendererHtmlUrl.pathname;
  } catch {
    return false;
  }
}

function loadRenderer(window: BrowserWindow, targetUrl?: string): void {
  if (targetUrl !== undefined && navigationAllowed(targetUrl)) {
    void window.loadURL(targetUrl);

    return;
  }

  const configuredUrl = process.env["NYTE_RENDERER_URL"];

  if (configuredUrl !== undefined) {
    void window.loadURL(configuredUrl);

    return;
  }

  if (localProxy !== undefined) {
    void window.loadURL(localProxy.origin);

    return;
  }

  if (existsSync(rendererHtmlPath)) {
    void window.loadFile(rendererHtmlPath);

    return;
  }

  void window.loadURL("about:blank");
}

function createWindow(parent?: BrowserWindow, url?: string): BrowserWindow {
  const parentBounds =
    parent !== undefined && !parent.isDestroyed() ? parent.getBounds() : undefined;
  const window = new BrowserWindow({
    width: parentBounds?.width ?? 1280,
    height: parentBounds?.height ?? 820,
    ...(parentBounds === undefined ? {} : { x: parentBounds.x + 24, y: parentBounds.y + 24 }),
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    show: false,
    title: "Nyte",
    backgroundColor: windowBackgroundColor(),
    ...(process.platform === "darwin" ? macOSWindowChrome() : {}),
    webPreferences: {
      preload: preloadPath,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
    },
  });

  browserHost?.hostWindow(window);

  let shown = false;
  let revealTimer: ReturnType<typeof setTimeout> | undefined;

  const present = (): void => {
    if (revealTimer !== undefined) {
      clearTimeout(revealTimer);
      revealTimer = undefined;
    }
    if (shown || window.isDestroyed()) return;
    shown = true;
    window.show();
  };

  windowPresenters.set(window, present);

  window.once("ready-to-show", () => {
    revealTimer = setTimeout(present, REVEAL_SAFETY_MS);
  });

  window.webContents.once("did-fail-load", present);
  window.on("page-title-updated", (event) => event.preventDefault());

  const placeButtons = (): void => placeWindowButtons(window);
  const fullscreenChanged = (): void => {
    placeWindowButtons(window);
    sendFullscreen(window);
  };
  const zoomChanged = (): void => {
    placeWindowButtons(window);
    sendZoom(window, window.webContents.getZoomFactor());
  };

  window.webContents.on("did-finish-load", () => {
    fullscreenChanged();
    sendZoom(window, window.webContents.getZoomFactor());
  });
  window.webContents.on("zoom-changed", zoomChanged);
  window.on("move", placeButtons);
  window.on("resize", placeButtons);
  window.on("enter-full-screen", fullscreenChanged);
  window.on("leave-full-screen", fullscreenChanged);
  screen.on("display-metrics-changed", placeButtons);

  const updateWindowBackground = (): void => {
    if (window.isDestroyed()) return;
    window.setBackgroundColor(windowBackgroundColor());

    if (process.platform === "darwin") {
      window.setVibrancy(nativeTheme.shouldUseHighContrastColors ? null : "sidebar");
    }
  };

  nativeTheme.on("updated", updateWindowBackground);

  window.on("closed", () => {
    nativeTheme.off("updated", updateWindowBackground);
    screen.off("display-metrics-changed", placeButtons);
  });

  window.webContents.setWindowOpenHandler(({ url: nextUrl }) => {
    openExternalLink(nextUrl);

    return { action: "deny" };
  });

  window.webContents.on("will-navigate", (event, nextUrl) => {
    if (nextUrl === window.webContents.getURL() || navigationAllowed(nextUrl)) return;
    event.preventDefault();
    openExternalLink(nextUrl);
  });

  loadRenderer(window, url);

  return window;
}

function createTab(parent?: BrowserWindow, url?: string): BrowserWindow {
  const anchor = parent ?? BrowserWindow.getFocusedWindow() ?? undefined;
  const next = createWindow(anchor, url);

  if (process.platform === "darwin" && anchor !== undefined && !anchor.isDestroyed()) {
    anchor.addTabbedWindow(next);
  }

  return next;
}

function dispatchMenuCommand(command: ShellMenuCommand): void {
  const target = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];

  if (target === undefined || target.isDestroyed()) return;
  target.webContents.send(SHELL_CHANNELS.onMenuCommand, command);
}

function getAppInfo(): ShellAppInfo {
  const osName =
    process.platform === "darwin" ? `macOS ${release()}` : `${process.platform} ${release()}`;

  return {
    name: app.getName(),
    version: app.getVersion(),
    os: osName,
    arch: process.arch,
    electron: process.versions.electron,
    chrome: process.versions.chrome,
  };
}

async function checkForUpdates(): Promise<ShellUpdateStatus> {
  if (!app.isPackaged) {
    return { status: "unavailable" };
  }

  return { status: "idle" };
}

void Promise.all([app.whenReady(), earlyProxy]).then(([, startedProxy]) => {
  localProxy = startedProxy;

  unregisterOsVerbs = registerOsVerbs({
    createWindow,
    createTab,
    checkForUpdates,
    getAppInfo,
    onWindowReady: (window) => {
      windowPresenters.get(window)?.();
    },
    onZoomUpdated: (window, factor) => {
      placeWindowButtons(window);
      sendZoom(window, factor);
      browserHost?.surfaces.windowZoomed(window);
    },
  });

  browserHost = startBrowserHost();

  if (localProxy !== undefined) {
    installProxyCredential(session.defaultSession.webRequest, localProxy);
  }

  createWindow();

  Menu.setApplicationMenu(
    buildApplicationMenu({
      name: app.getName(),
      dispatch: dispatchMenuCommand,
      newWindow: () => {
        createWindow(BrowserWindow.getFocusedWindow() ?? undefined);
      },
      checkForUpdates: () => {
        void checkForUpdates();
      },
    }),
  );

  if (process.env["NYTE_DISABLE_BROWSER_SERVICE"] !== "1") {
    browserService = startBrowserService({ nyteHome, surfaces: browserHost.surfaces });
  }
});

app.on("will-quit", () => {
  browserService?.stop();
  browserService = undefined;
  browserHost?.stop();
  browserHost = undefined;
  void localProxy?.close();
  localProxy = undefined;
  unregisterOsVerbs?.();
  unregisterOsVerbs = undefined;
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("activate", () => {
  void app.whenReady().then(() => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});
