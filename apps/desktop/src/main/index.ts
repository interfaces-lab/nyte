import { existsSync } from "node:fs";
import { homedir, release, userInfo } from "node:os";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { app, BrowserWindow, dialog, Menu, nativeTheme, screen, session, shell } from "electron";
import { SHELL_CHANNELS } from "../shared/bridge-contract.ts";
import { findPackagedBuild, PACKAGED_BUILDS } from "../shared/desktop-builds.ts";
import type { ServerActivity } from "../shared/update-state.ts";
import type {
  ShellAppInfo,
  ShellMenuCommand,
  ShellUpdateStatus,
} from "../shared/bridge-contract.ts";
import { Alerts } from "./alerts.ts";
import { buildApplicationMenu } from "./app-menu.ts";
import { startBrowserService } from "./browser-service.ts";
import { registerCanvasPreview, withoutPreviews } from "./canvas-preview.ts";
import { codeMenuTemplate } from "./code-menu.ts";
import { startCodeWindows } from "./code-windows.ts";
import type { CodeWindows, CodeWindowStart } from "./code-windows.ts";
import type { BrowserServiceHandle } from "./browser-service.ts";
import { startBrowserHost } from "./browser/browser-host.ts";
import type { BrowserHost } from "./browser/browser-host.ts";
import { installStagedCli } from "./dialogs.ts";
import { createHostTray } from "./host-tray.ts";
import type { HostTray } from "./host-tray.ts";
import type { HostProbe } from "./host-status.ts";
import { installLaunchAgent, LAUNCH_AGENT_LABEL } from "./launchd.ts";
import { launchctl, LEGACY_HOST_LABEL, retireLegacyHost } from "./legacy-host.ts";
import { installProxyCredential, startLocalProxy } from "./local-proxy.ts";
import type { LocalProxyHandle } from "./local-proxy.ts";
import { adoptStagedCli, stageCli } from "./native/cli.ts";
import { createOpenWith } from "./open-with.ts";
import { registerOsVerbs, safeExternalUrl } from "./os-verbs.ts";
import { followServer, readActivity, readActivityAt, runWorking } from "./server-link.ts";
import type { ServerLink } from "./server-link.ts";
import { ensureServer, retireServer } from "./server-process.ts";
import { macOSTrafficLightPosition } from "./traffic-lights.ts";
import { registerUpdates } from "./updates/updates.ts";
import { macOSWindowChrome, windowBackgroundColor } from "./window-chrome.ts";

const build = app.isPackaged ? findPackagedBuild(app.getName()) : null;

const chosenHome = process.env["NYTE_HOME"] !== undefined;

const userDataDir = app.commandLine.getSwitchValue("user-data-dir");

if (userDataDir !== "") app.setPath("userData", userDataDir);

if (build?.homeInUserData === true) {
  process.env["NYTE_HOME"] = join(app.getPath("userData"), "nyte");
}

const nyteHome =
  process.env["NYTE_HOME"] ?? join(homedir(), app.isPackaged ? ".nyte" : ".nyte-dev");

const socketPath = join(nyteHome, "server", "nyte.sock");

const bundledNyte =
  app.isPackaged && process.platform !== "win32" ? join(process.resourcesPath, "nyte") : undefined;
const preloadPath = join(import.meta.dirname, "../preload/index.cjs");
const rawRendererDist = process.env["NYTE_RENDERER_DIST"];
const explicitRendererDist =
  rawRendererDist !== undefined && rawRendererDist.trim() !== "" ? rawRendererDist : undefined;
const rendererDistPath = explicitRendererDist ?? resolve(import.meta.dirname, "../renderer");
const rendererHtmlPath = join(rendererDistPath, "index.html");
const rendererHtmlUrl = pathToFileURL(rendererHtmlPath);

const MIN_WIDTH = 500;
const MIN_HEIGHT = 520;
const CODE_MIN_WIDTH = 720;
const ZOOM_STEP = 0.1;
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 3;
const REVEAL_SAFETY_MS = 350;

const windowPresenters = new WeakMap<BrowserWindow, () => void>();

let unregisterOsVerbs: (() => void) | undefined;
let unregisterCanvasPreview: (() => void) | undefined;
let browserService: BrowserServiceHandle | undefined;
let browserHost: BrowserHost | undefined;
let codeWindows: CodeWindows | undefined;
let localProxy: LocalProxyHandle | undefined;
let serverLink: ServerLink | undefined;
let hostTray: HostTray | undefined;
let trayChat: string | undefined;
let updates: Awaited<ReturnType<typeof registerUpdates>> | undefined;
let serverProcess: Pick<HostProbe, "starting" | "stale" | "failed"> = {
  starting: false,
  stale: false,
  failed: false,
};

const updatesReady = Promise.withResolvers<void>();
const readyWindows = new WeakSet<BrowserWindow>();
const alerts = new Alerts(() => BrowserWindow.getFocusedWindow() !== null);

const earlyProxy: Promise<LocalProxyHandle | undefined> =
  process.env["NYTE_RENDERER_URL"] === undefined
    ? startLocalProxy({
        socketPath,
        rendererDist: explicitRendererDist ?? (app.isPackaged ? rendererDistPath : undefined),
        rendererPort: Number(process.env["NYTE_RENDERER_PORT"]) || undefined,
        portFile: join(app.getPath("userData"), "window-port"),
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

function loadCode(window: BrowserWindow, query: Readonly<Record<string, string>>): void {
  const url = new URL("code.html", process.env["NYTE_RENDERER_URL"] ?? localProxy?.origin);

  url.search = new URLSearchParams(query).toString();
  void window.loadURL(url.toString());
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

function createWindow(parent?: BrowserWindow, url?: string, code?: CodeWindowStart): BrowserWindow {
  const parentBounds =
    parent !== undefined && !parent.isDestroyed() ? parent.getBounds() : undefined;
  const window = new BrowserWindow({
    width: parentBounds?.width ?? 1280,
    height: parentBounds?.height ?? 820,
    ...(parentBounds === undefined ? {} : { x: parentBounds.x + 24, y: parentBounds.y + 24 }),
    ...code?.bounds,
    minWidth: code === undefined ? MIN_WIDTH : CODE_MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    show: false,
    title: code?.title ?? "Nyte",
    backgroundColor: windowBackgroundColor(),
    ...(process.platform === "darwin" ? macOSWindowChrome() : {}),
    webPreferences: {
      preload: preloadPath,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: code === undefined,
    },
  });

  if (code === undefined) browserHost?.hostWindow(window);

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

  if (code === undefined) loadRenderer(window, url);
  else loadCode(window, code.query);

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

function shownWindows(): BrowserWindow[] {
  return withoutPreviews(BrowserWindow.getAllWindows());
}

function appWindows(): BrowserWindow[] {
  return shownWindows().filter((window) => codeWindows?.has(window) !== true);
}

function dispatchMenuCommand(command: ShellMenuCommand): void {
  const focused = BrowserWindow.getFocusedWindow();
  const target = focused !== null && appWindows().includes(focused) ? focused : appWindows()[0];

  if (target === undefined || target.isDestroyed()) return;
  target.webContents.send(SHELL_CHANNELS.onMenuCommand, command);
}

function openNyte(): void {
  const window = appWindows().at(-1) ?? createWindow();

  if (readyWindows.has(window)) revealWindow(window);
}

function zoomFocused(step: -1 | 0 | 1): void {
  const window = BrowserWindow.getFocusedWindow();

  if (window === null || window.isDestroyed()) return;
  const now = window.webContents.getZoomFactor();
  const next = step === 0 ? 1 : Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, now + step * ZOOM_STEP));

  window.webContents.setZoomFactor(next);
  placeWindowButtons(window);
  sendZoom(window, next);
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
  await updatesReady.promise;
  await updates?.click();

  if (!app.isPackaged || updates === undefined) return { status: "unavailable" };
  const state = updates.state();

  return state.kind === "idle" || state.kind === "failed"
    ? { status: "idle" }
    : { status: "available", version: state.version };
}

const IDLE: ServerActivity = { runs: 0, jobs: 0 };

function serverActivity(): Promise<ServerActivity> {
  const server = serverLink?.server();

  return server === undefined ? Promise.resolve(IDLE) : readActivity(server).catch(() => IDLE);
}

let serverWork: Promise<void> | undefined;

function keepServer(): void {
  if (bundledNyte === undefined) return;
  const command = { nyte: bundledNyte, nyteHome, node: process.execPath };

  serverWork ??= (async () => {
    serverProcess = { ...serverProcess, starting: true };
    hostTray?.refresh();
    const started = await ensureServer(command, async () => {
      const activity = await readActivityAt(socketPath);

      return activity.runs === 0 && activity.jobs === 0;
    });

    if (started.kind === "failed") {
      console.error(`Couldn't start the Nyte server: ${started.message}`);
    }
    serverProcess = {
      starting: false,
      stale: started.kind === "stale",
      failed: started.kind === "failed",
    };
  })().finally(() => {
    serverWork = undefined;
    hostTray?.refresh();
  });
}

const loginNyte =
  process.platform === "darwin" && build === PACKAGED_BUILDS.production && !chosenHome
    ? bundledNyte
    : undefined;

// WARNING: the old app's host serves the same socket; while it runs, the new server can't start.
async function retireOldHost(): Promise<void> {
  if (loginNyte === undefined) return;

  const { uid } = userInfo();
  const retired = await retireLegacyHost(launchctl, uid);

  if (retired !== "retired") return;
  console.info(
    `Turned off the old Nyte app's host. To undo it: launchctl enable gui/${String(uid)}/${LEGACY_HOST_LABEL}`,
  );
  await retireServer({ nyte: loginNyte, nyteHome, node: process.execPath });
}

// WARNING: an app run from a disk image or a translocated copy would point the login agent at a path that goes away.
function startServerAtLogin(): void {
  if (loginNyte === undefined || !app.isInApplicationsFolder()) return;

  installLaunchAgent({
    nyte: loginNyte,
    nyteHome,
    node: process.execPath,
    logPath: join(homedir(), "Library", "Logs", `${LAUNCH_AGENT_LABEL}.log`),
  });
}

let wasWorking = false;

function followSnapshot(link: ServerLink): void {
  link.subscribe((snapshot) => {
    alerts.update(snapshot);
    hostTray?.refresh();

    const working = snapshot.rows.some(runWorking);

    if (serverProcess.stale && snapshot.connected && wasWorking && !working) keepServer();
    wasWorking = working;
  });
}

function frontmostReadyWindow(): BrowserWindow | undefined {
  const focused = BrowserWindow.getFocusedWindow();

  if (focused !== null && readyWindows.has(focused)) return focused;

  return appWindows().findLast((window) => !window.isDestroyed() && readyWindows.has(window));
}

function revealWindow(window: BrowserWindow): void {
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

const openWith = createOpenWith({
  send: (folder) => {
    const target = frontmostReadyWindow();

    if (target === undefined) return false;
    revealWindow(target);
    target.webContents.send(SHELL_CHANNELS.onOpenFolder, folder);

    return true;
  },
  open: () => {
    if (app.isReady() && appWindows().length === 0) createWindow();
  },
  failed: (path, message) => dialog.showErrorBox(`Couldn't open ${basename(path)}`, message),
});

app.on("open-file", (event, path) => {
  event.preventDefault();
  openWith.add(path);
});

app.on("before-quit", (event) => {
  if (updates?.installOnQuit() === true) event.preventDefault();
});

void Promise.all([app.whenReady(), earlyProxy]).then(([, startedProxy]) => {
  localProxy = startedProxy;

  unregisterOsVerbs = registerOsVerbs({
    createWindow,
    createTab,
    checkForUpdates,
    getAppInfo,
    onWindowReady: (window) => {
      windowPresenters.get(window)?.();
      if (codeWindows?.has(window) === true) return;
      readyWindows.add(window);
      openWith.ready();
      if (trayChat !== undefined) {
        window.webContents.send(SHELL_CHANNELS.onNotificationClick, trayChat);
      }
      trayChat = undefined;
    },
    onZoomUpdated: (window, factor) => {
      placeWindowButtons(window);
      sendZoom(window, factor);
      browserHost?.surfaces.windowZoomed(window);
    },
  });

  codeWindows = startCodeWindows({
    create: (start) => createWindow(undefined, undefined, start),
    openNyte,
    home: nyteHome,
  });
  browserHost = startBrowserHost();
  unregisterCanvasPreview = registerCanvasPreview();

  if (localProxy !== undefined) {
    installProxyCredential(session.defaultSession.webRequest, localProxy);
  }

  void retireOldHost()
    .catch((cause: unknown) => console.error("Couldn't turn off the old Nyte app's host", cause))
    .then(startServerAtLogin)
    .catch((cause: unknown) =>
      console.error("Couldn't set Nyte to start its server at login", cause),
    )
    .finally(keepServer);
  serverLink = followServer(socketPath);
  followSnapshot(serverLink);

  createWindow();

  const cli =
    bundledNyte === undefined
      ? undefined
      : stageCli({
          resources: process.resourcesPath,
          stages: join(app.getPath("userData"), "cli"),
        });

  const menu = buildApplicationMenu({
    name: app.getName(),
    dispatch: dispatchMenuCommand,
    newWindow: () => {
      createWindow(BrowserWindow.getFocusedWindow() ?? undefined);
    },
    checkForUpdates: () => {
      void checkForUpdates();
    },
    ...(cli === undefined
      ? {}
      : { installCli: () => void installStagedCli(homedir(), nyteHome, cli) }),
  });

  const updateItem = menu.getMenuItemById("check-for-updates");

  void (async () => {
    if (updateItem !== null) {
      updates = await registerUpdates({
        item: updateItem,
        activity: serverActivity,
        confirmQuit: () => true,
        beforeRelaunch: async () => undefined,
        publish: () => undefined,
        publishChannel: () => undefined,
      }).catch((cause: unknown) => {
        console.error("Couldn't set up updates", cause);

        return undefined;
      });
    }

    updatesReady.resolve();
  })();

  const codeMenu = Menu.buildFromTemplate(
    codeMenuTemplate({
      name: app.getName(),
      command: (command) => codeWindows?.command(command),
      newWindow: () => codeWindows?.newWindow(),
      openNyte,
      zoom: zoomFocused,
    }),
  );

  // WARNING: macOS has one menu bar for the app; it has to follow which kind of window is in front.
  app.on("browser-window-focus", (_event, window) => {
    Menu.setApplicationMenu(codeWindows?.has(window) === true ? codeMenu : menu);
  });
  Menu.setApplicationMenu(menu);

  if (process.platform === "darwin") {
    hostTray = createHostTray({
      link: serverLink,
      process: () => serverProcess,
      ...(bundledNyte === undefined ? {} : { start: keepServer }),
      checkForUpdates: () => void checkForUpdates(),
      updateState: () => updates?.state() ?? { kind: "idle" },
      openApp: () => {
        app.focus({ steal: true });
        const window = appWindows().at(-1);

        if (window === undefined) createWindow();
        else revealWindow(window);
      },
      openChat: (id) => {
        app.focus({ steal: true });
        const window = frontmostReadyWindow();

        if (window === undefined) {
          trayChat = id;
          if (appWindows().length === 0) createWindow();

          return;
        }
        revealWindow(window);
        window.webContents.send(SHELL_CHANNELS.onNotificationClick, id);
      },
      openSettings: () => {
        app.focus({ steal: true });
        const window = appWindows().at(-1) ?? createWindow();
        revealWindow(window);
        window.webContents.send(SHELL_CHANNELS.onMenuCommand, "settings");
      },
    });
  }

  void cli
    ?.then((staged) => adoptStagedCli(nyteHome, staged, app.getVersion()))
    .catch((cause: unknown) => console.error("Couldn't stage the nyte command", cause));

  if (process.env["NYTE_DISABLE_BROWSER_SERVICE"] !== "1") {
    browserService = startBrowserService({ nyteHome, surfaces: browserHost.surfaces });
  }
});

app.on("will-quit", () => {
  if (app.isReady()) session.defaultSession.flushStorageData();
  serverLink?.stop();
  serverLink = undefined;
  browserService?.stop();
  browserService = undefined;
  browserHost?.stop();
  browserHost = undefined;
  void localProxy?.close();
  localProxy = undefined;
  unregisterOsVerbs?.();
  unregisterOsVerbs = undefined;
  unregisterCanvasPreview?.();
  unregisterCanvasPreview = undefined;
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("activate", () => {
  void app.whenReady().then(() => {
    if (shownWindows().length === 0) createWindow();
  });
});
