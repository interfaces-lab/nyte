import { homedir, release, userInfo } from "node:os";
import { basename, join } from "node:path";
import { app, BrowserWindow, dialog, Menu, nativeTheme, session, shell } from "electron";
import { SHELL_CHANNELS } from "../shared/bridge-contract.ts";
import { findPackagedBuild, PACKAGED_BUILDS } from "../shared/desktop-builds.ts";
import { REVEAL_BACKSTOP_MS } from "../shared/splash.ts";
import type { ServerActivity } from "../shared/update-state.ts";
import type {
  ShellAppInfo,
  ShellMenuCommand,
  ShellUpdateStatus,
} from "../shared/bridge-contract.ts";
import { Alerts } from "./alerts.ts";
import { buildApplicationMenu } from "./app-menu.ts";
import { surviveClosedPipe } from "./broken-pipe.ts";
import { guardAppSession } from "./app-permissions.ts";
import { agentBrowserPages } from "./browser/agent-pages.ts";
import type { BrowserPages } from "./browser/agent-pages.ts";
import { registerCanvasPreview, withoutPreviews } from "./canvas-preview.ts";
import { codeMenuTemplate } from "./code-menu.ts";
import { startCodeWindows } from "./code-windows.ts";
import type { CodeWindows, CodeWindowStart } from "./code-windows.ts";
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
import { followServer, readActivity, runWorking } from "./server-link.ts";
import type { ServerLink } from "./server-link.ts";
import { recoverRenderer } from "./renderer-recovery.ts";
import { ensureServer, retireServer } from "./server-process.ts";
import { themeSource } from "./theme-source.ts";
import { trustAppWindow } from "./trusted-sender.ts";
import { macOSTrafficLightPosition } from "./traffic-lights.ts";
import { registerUpdates } from "./updates/updates.ts";
import { followSystem, macOSWindowChrome, windowBackgroundColor } from "./window-chrome.ts";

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

const MIN_WIDTH = 500;
const MIN_HEIGHT = 520;
const CODE_MIN_WIDTH = 720;
const ZOOM_STEP = 0.1;
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 3;

const windowPresenters = new WeakMap<BrowserWindow, () => void>();

let unregisterOsVerbs: (() => void) | undefined;
let unregisterCanvasPreview: (() => void) | undefined;
let browserPages: BrowserPages | undefined;
let browserHost: BrowserHost | undefined;
let codeWindows: CodeWindows | undefined;
let localProxy: LocalProxyHandle | undefined;
let serverLink: ServerLink | undefined;
let hostTray: HostTray | undefined;
let chatToOpen: string | undefined;
let updates: Awaited<ReturnType<typeof registerUpdates>> | undefined;
let serverProcess: Pick<HostProbe, "starting" | "stale" | "failed"> = {
  starting: false,
  stale: false,
  failed: false,
};

const updatesReady = Promise.withResolvers<void>();
const readyWindows = new WeakSet<BrowserWindow>();
const alerts = new Alerts({
  focused: () => BrowserWindow.getFocusedWindow() !== null,
  openChat,
});

surviveClosedPipe(process.stdout);
surviveClosedPipe(process.stderr);

// WARNING: a second copy would start its proxy on another port and move the windows' origin, and their storage, with it.
const firstCopy = app.requestSingleInstanceLock();

if (firstCopy) app.on("second-instance", () => void app.whenReady().then(comeForward));
else app.exit(0);

const earlyProxy: Promise<LocalProxyHandle | undefined> =
  firstCopy && process.env["NYTE_RENDERER_URL"] === undefined
    ? startLocalProxy({
        socketPath,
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

function rendererUrl(): string | undefined {
  return process.env["NYTE_RENDERER_URL"] ?? localProxy?.origin;
}

function navigationAllowed(url: string): boolean {
  const origin = URL.parse(rendererUrl() ?? "")?.origin;

  return origin !== undefined && URL.parse(url)?.origin === origin;
}

function loadCode(window: BrowserWindow, query: Readonly<Record<string, string>>): void {
  const url = new URL("code.html", rendererUrl());

  url.search = new URLSearchParams(query).toString();
  void window.loadURL(url.toString());
}

function loadRenderer(window: BrowserWindow, targetUrl?: string): void {
  void window.loadURL(
    targetUrl !== undefined && navigationAllowed(targetUrl)
      ? targetUrl
      : (rendererUrl() ?? "about:blank"),
  );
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

  trustAppWindow(window);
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
    revealTimer = setTimeout(present, REVEAL_BACKSTOP_MS);
  });

  window.webContents.once("did-fail-load", present);
  window.on("page-title-updated", (event) => event.preventDefault());

  const stopRecovering = recoverRenderer(window, {
    gone: () => {
      readyWindows.delete(window);
      codeWindows?.lost(window);
      if (shown) return;
      clearTimeout(revealTimer);
      revealTimer = undefined;
      window.webContents.once("did-finish-load", () => {
        revealTimer = setTimeout(present, REVEAL_BACKSTOP_MS);
      });
    },
    reload: () => window.webContents.reload(),
  });

  window.once("closed", stopRecovering);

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
  followSystem(window, placeButtons);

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

function serverActivity(link: ServerLink): Promise<ServerActivity> {
  const server = link.server();

  return server === undefined ? Promise.resolve(IDLE) : readActivity(server).catch(() => IDLE);
}

let serverWork: Promise<void> | undefined;

function keepServer(link: ServerLink): void {
  if (bundledNyte === undefined) return;
  const command = { nyte: bundledNyte, nyteHome, node: process.execPath };

  serverWork ??= (async () => {
    serverProcess = { ...serverProcess, starting: true };
    hostTray?.refresh();
    const started = await ensureServer(command, async () => {
      const activity = await readActivity(link.connection);

      return activity.runs === 0 && activity.jobs === 0;
    });

    if (started.kind === "failed") {
      console.error(`Couldn't start the Nyte server: ${started.message}`);
    }
    // WARNING: a window's page comes from the server, so one loaded before this build's server ran is another build's renderer.
    if (started.kind === "started" || started.kind === "replaced") {
      for (const window of shownWindows()) window.webContents.reload();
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

    if (serverProcess.stale && snapshot.connected && wasWorking && !working) keepServer(link);
    wasWorking = working;
  });
}

function frontmostReadyWindow(): BrowserWindow | undefined {
  const focused = BrowserWindow.getFocusedWindow();

  if (focused !== null && readyWindows.has(focused)) return focused;

  return appWindows().findLast((window) => !window.isDestroyed() && readyWindows.has(window));
}

function comeForward(): void {
  const front = BrowserWindow.getFocusedWindow() ?? shownWindows().at(-1);

  if (front === undefined) {
    createWindow();
  } else if (front.isVisible() || front.isMinimized()) {
    revealWindow(front);
  }
}

function revealWindow(window: BrowserWindow): void {
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

function openChat(id: string): void {
  app.focus({ steal: true });
  const window = frontmostReadyWindow();

  if (window === undefined) {
    chatToOpen = id;
    if (appWindows().length === 0) createWindow();

    return;
  }
  revealWindow(window);
  window.webContents.send(SHELL_CHANNELS.onNotificationClick, id);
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

const theme = themeSource(join(app.getPath("userData"), "theme"));

void Promise.all([app.whenReady(), earlyProxy]).then(([, startedProxy]) => {
  localProxy = startedProxy;
  nativeTheme.themeSource = theme.kept;

  unregisterOsVerbs = registerOsVerbs({
    createWindow,
    checkForUpdates,
    getAppInfo,
    keepTheme: (chosen) => theme.keep(chosen),
    onWindowReady: (window) => {
      windowPresenters.get(window)?.();
      codeWindows?.ready(window);
      if (codeWindows?.has(window) === true) return;
      readyWindows.add(window);
      openWith.ready();
      if (chatToOpen !== undefined) {
        window.webContents.send(SHELL_CHANNELS.onNotificationClick, chatToOpen);
      }
      chatToOpen = undefined;
    },
    onZoomUpdated: (window, factor) => {
      placeWindowButtons(window);
      sendZoom(window, factor);
      browserHost?.surfaces.windowZoomed(window);
    },
  });

  codeWindows = startCodeWindows({
    create: (start) => createWindow(undefined, undefined, start),
    openNyte: (chat) => (chat === undefined ? openNyte() : openChat(chat)),
    home: nyteHome,
  });
  browserHost = startBrowserHost();
  unregisterCanvasPreview = registerCanvasPreview();
  browserPages =
    process.env["NYTE_DISABLE_BROWSER_SERVICE"] === "1"
      ? undefined
      : agentBrowserPages({ nyteHome, surfaces: browserHost.surfaces });

  const link = followServer(
    socketPath,
    browserPages === undefined ? {} : { browser: { "browser.act": browserPages.act } },
  );

  serverLink = link;
  followSnapshot(link);

  guardAppSession(session.defaultSession);
  if (localProxy !== undefined) {
    installProxyCredential(session.defaultSession.webRequest, localProxy);
  }

  void retireOldHost()
    .catch((cause: unknown) => console.error("Couldn't turn off the old Nyte app's host", cause))
    .then(startServerAtLogin)
    .catch((cause: unknown) =>
      console.error("Couldn't set Nyte to start its server at login", cause),
    )
    .finally(() => keepServer(link));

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
        activity: () => serverActivity(link),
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
      link,
      process: () => serverProcess,
      ...(bundledNyte === undefined ? {} : { start: () => keepServer(link) }),
      checkForUpdates: () => void checkForUpdates(),
      updateState: () => updates?.state() ?? { kind: "idle" },
      openApp: () => {
        app.focus({ steal: true });
        const window = appWindows().at(-1);

        if (window === undefined) createWindow();
        else revealWindow(window);
      },
      openChat,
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
});

app.on("will-quit", () => {
  if (app.isReady()) session.defaultSession.flushStorageData();
  serverLink?.stop();
  serverLink = undefined;
  browserPages?.releaseAll();
  browserPages = undefined;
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
