import { existsSync, statSync } from "node:fs";
import { homedir, release } from "node:os";
import { basename, dirname, join } from "node:path";
import {
  app,
  BrowserWindow,
  dialog,
  nativeTheme,
  protocol,
  screen,
  session,
  shell,
} from "electron";
import { SHELL_CHANNELS } from "../shared/bridge-contract.ts";
import { findPackagedBuild, PACKAGED_BUILDS } from "../shared/desktop-builds.ts";
import { PREVIEW_SCHEME } from "../shared/file-preview.ts";
import { REVEAL_BACKSTOP_MS } from "../shared/splash.ts";
import { errorMessage } from "../shared/error-message.ts";
import type { ServerActivity } from "../shared/update-state.ts";
import type { ShellAppInfo, ShellUpdates, ShellUpdateStatus } from "../shared/bridge-contract.ts";
import { Alerts } from "./alerts.ts";
import { surviveClosedPipe } from "./broken-pipe.ts";
import { guardAppSession } from "./app-permissions.ts";
import { agentBrowserPages } from "./browser/agent-pages.ts";
import type { BrowserPages } from "./browser/agent-pages.ts";
import { startCodeWindows } from "./code-windows.ts";
import type { CodeWindows, CodeWindowStart } from "./code-windows.ts";
import type { Rect } from "./code-window-layout.ts";
import { startBrowserHost } from "./browser/browser-host.ts";
import type { BrowserHost } from "./browser/browser-host.ts";
import { createDefaultApp } from "./default-app.ts";
import { installStagedCli, mayLoseText } from "./dialogs.ts";
import { keepUnsavedText } from "./kept-text.ts";
import { generalSettingsStore, startWindow } from "./general-settings.ts";
import { boundsKeeper } from "./kept-bounds.ts";
import { frontOrder } from "./front-order.ts";
import { desktopFrontend, frontendMenu } from "./frontend.ts";
import { followDockIcon } from "./dock-icon.ts";
import { followHostTray } from "./host-tray.ts";
import type { HostTray } from "./host-tray.ts";
import type { HostProbe } from "./host-status.ts";
import { retireOldInstalls } from "./legacy-host.ts";
import { hostWindows } from "./hosts/host-windows.ts";
import { startLocalProxy } from "./local-proxy.ts";
import type { LocalProxyHandle } from "./local-proxy.ts";
import { adoptStagedCli, bundledVersion, stageCli, stagedNyte } from "./native/cli.ts";
import { createOpenWith } from "./open-with.ts";
import { registerOsVerbs, safeExternalUrl } from "./os-verbs.ts";
import { quitWithServer } from "./quit-with-server.ts";
import { followServer, readActivity } from "./server-link.ts";
import type { ServerLink } from "./server-link.ts";
import { recoverWindow } from "./renderer-recovery.ts";
import { serverForSettings } from "./settings-server.ts";
import {
  drifted,
  ensureServer,
  replaceRuntime,
  restartServer,
  reviveServer,
  serverCrashed,
  stopKeeping,
} from "./server-process.ts";
import type { ServerCommand, ServerStart } from "./server-process.ts";
import { devServer, ownServer, startServer } from "./server-startup.ts";
import { broadcast, registerSettingsVerbs } from "./settings-verbs.ts";
import type { SettingsUpdates } from "./settings-verbs.ts";
import type { SettingsWindowStart } from "./settings-window.ts";
import { themeSource } from "./theme-source.ts";
import { trustAppWindow } from "./trusted-sender.ts";
import { macOSTrafficLightPosition } from "./traffic-lights.ts";
import { takeQuietLaunch } from "./updates/quiet-relaunch.ts";
import { relaunchWatch } from "./updates/relaunch-watch.ts";
import { serverQuestion } from "./server-question.ts";
import { serverUpdate } from "./updates/server-update.ts";
import { restartToUpdate, shellUpdates as updatesView } from "./updates/shell-updates.ts";
import { installStagedBuild, readStagedBuild, watchStagedBuild } from "./updates/staged-build.ts";
import type { StagedBuild } from "./updates/staged-build.ts";
import { registerUpdates } from "./updates/updates.ts";
import { warmSettings } from "./warm-settings.ts";
import type { WarmSettings } from "./warm-settings.ts";
import { followSystem, macOSWindowChrome, windowBackgroundColor } from "./window-chrome.ts";
import { startWindowMenus } from "./window-menus.ts";
import type { WindowMenus } from "./window-menus.ts";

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

const stagedJson = join(nyteHome, "updates", "staged.json");

const appBundle = app.isPackaged
  ? dirname(dirname(dirname(process.execPath)))
  : "/Applications/Nyte.app";

const stagesCli = app.isPackaged && process.platform !== "win32";
const stages = join(app.getPath("userData"), "cli");
const preloadPath = join(import.meta.dirname, "../preload/index.cjs");

const MIN_WIDTH = 500;
const MIN_HEIGHT = 520;
const CODE_MIN_WIDTH = 720;
const ZOOM_STEP = 0.1;
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 3;
const mainWindowPlace = boundsKeeper(join(app.getPath("userData"), "main-window.json"), {
  workAreas: () => screen.getAllDisplays().map((display) => display.workArea),
  least: { width: MIN_WIDTH, height: MIN_HEIGHT },
});
const quietLaunchPath = join(app.getPath("userData"), "quiet-launch.json");

const windowPresenters = new WeakMap<BrowserWindow, () => void>();
const windowsInFront = frontOrder();

let unregisterOsVerbs: (() => void) | undefined;
let unregisterSettingsVerbs: (() => void) | undefined;
let browserPages: BrowserPages | undefined;
let browserHost: BrowserHost | undefined;
let codeWindows: CodeWindows | undefined;
let settingsWindow: WarmSettings | undefined;
let localProxy: LocalProxyHandle | undefined;
let serverLink: ServerLink | undefined;
let hostTray: HostTray | undefined;
let menus: WindowMenus | undefined;
let unsent: readonly [channel: string, value: string] | undefined;
let updates: Awaited<ReturnType<typeof registerUpdates>> | undefined;
const devCommand = app.isPackaged ? undefined : devServer(process.env, nyteHome);
let serverCommand: Promise<ServerCommand> | undefined =
  devCommand === undefined ? undefined : Promise.resolve(devCommand);
let stagedBuild: StagedBuild | undefined;
let stopWatchingStaged: (() => void) | undefined;
let serverProcess: Pick<HostProbe, "starting" | "failed"> = { starting: false, failed: false };

const updatesReady = Promise.withResolvers<void>();
const readyWindows = new WeakSet<BrowserWindow>();

const alerts = new Alerts({
  focused: () => BrowserWindow.getFocusedWindow() !== null,
  openChat,
});

protocol.registerSchemesAsPrivileged([
  {
    scheme: PREVIEW_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
  },
]);

surviveClosedPipe(process.stdout);
surviveClosedPipe(process.stderr);

const firstCopy = app.requestSingleInstanceLock();

if (firstCopy) app.on("second-instance", () => void app.whenReady().then(comeForward));
else app.exit(0);

const frontend = desktopFrontend({
  path: join(app.getPath("userData"), "frontend.json"),
  tokenFor: (origin) => servers.proxy(origin)?.customToken,
  windows: appWindows,
  origin: (window) => servers.findOrigin(window),
  open: (origin, bounds) => createWindow(undefined, origin, undefined, bounds),
  keep: (act) =>
    unsaved.keepWhile((question) => mayLoseText("Switch Frontends", question), act, appWindows),
  changed: (source) => {
    menus?.refresh();
    findSettingsWindow()?.webContents.send(SHELL_CHANNELS.onFrontendChange, source);
  },
});

const earlyProxy: Promise<LocalProxyHandle | undefined> =
  firstCopy && process.env["NYTE_RENDERER_URL"] === undefined
    ? startLocalProxy({
        socketPath,
        renderers: frontend,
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

function sendActive(window: BrowserWindow, active: boolean): void {
  if (window.isDestroyed()) return;
  window.webContents.send(SHELL_CHANNELS.onActiveChange, active);
}

function sendZoom(window: BrowserWindow, factor: number): void {
  if (window.isDestroyed()) return;
  window.webContents.send(SHELL_CHANNELS.onZoomChange, factor);
}

function openExternalLink(url: string): void {
  void Promise.try(() => shell.openExternal(safeExternalUrl(url))).catch(() => undefined);
}

const servers = hostWindows({
  here: () => process.env["NYTE_RENDERER_URL"] ?? localProxy?.origin,
  openExternalLink,
  customSession: () => frontend.session,
  appWindows,
  front: (windows) => windowsInFront.front(windows),
  reveal: revealWindow,
  create: (url) => void createWindow(undefined, url),
  leaving: (window) => void readyWindows.delete(window),
});

function createWindow(
  parent?: BrowserWindow,
  url?: string,
  code?: CodeWindowStart | SettingsWindowStart,
  bounds?: Rect,
): BrowserWindow {
  const settings = code !== undefined && "html" in code;
  const parentBounds =
    parent !== undefined && !parent.isDestroyed() ? parent.getBounds() : undefined;
  const window = new BrowserWindow({
    width: parentBounds?.width ?? 1280,
    height: parentBounds?.height ?? 820,
    ...(parentBounds === undefined ? {} : { x: parentBounds.x + 24, y: parentBounds.y + 24 }),
    ...(code?.bounds ??
      bounds ??
      (code === undefined && parentBounds === undefined && appWindows().length === 0
        ? mainWindowPlace.bounds()
        : undefined)),
    minWidth: code === undefined ? MIN_WIDTH : "html" in code ? code.minWidth : CODE_MIN_WIDTH,
    minHeight: code !== undefined && "html" in code ? code.minHeight : MIN_HEIGHT,
    show: false,
    title: code?.title ?? "Nyte",
    backgroundColor: windowBackgroundColor(),
    ...(process.platform === "darwin" ? macOSWindowChrome() : {}),
    ...(settings && process.platform === "darwin"
      ? { minimizable: false, maximizable: false, fullscreenable: false }
      : {}),
    webPreferences: {
      session: code === undefined ? frontend.session : undefined,
      preload: preloadPath,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: code === undefined,
      // WARNING: a throttled renderer drops to background priority, and on a busy Mac Settings then takes seconds to open.
      backgroundThrottling: !settings,
    },
  });

  if (code !== undefined && "query" in code) servers.assign(window, code.origin);
  else servers.assign(window, settings ? servers.settingsOrigin() : servers.originIn(url, parent));
  trustAppWindow(window);
  windowsInFront.follow(window);
  if (code === undefined) {
    browserHost?.hostWindow(window);
    mainWindowPlace.follow(window);
  }

  let shown = false;
  let revealTimer: ReturnType<typeof setTimeout> | undefined;

  const present = (): void => {
    if (revealTimer !== undefined) {
      clearTimeout(revealTimer);
      revealTimer = undefined;
    }
    if (shown || window.isDestroyed()) return;
    shown = true;
    if (appHidden()) window.showInactive();
    else window.show();
  };

  if (!settings) {
    windowPresenters.set(window, present);

    window.once("ready-to-show", () => {
      revealTimer = setTimeout(present, REVEAL_BACKSTOP_MS);
    });

    window.webContents.once("did-fail-load", present);
  }
  window.on("page-title-updated", (event) => event.preventDefault());

  const stopRecovering = recoverWindow(window, dialog, () => {
    readyWindows.delete(window);
    codeWindows?.lost(window);
    settingsWindow?.lost(window);
    if (shown || settings) return;
    clearTimeout(revealTimer);
    revealTimer = undefined;
    window.webContents.once("did-finish-load", () => {
      revealTimer = setTimeout(present, REVEAL_BACKSTOP_MS);
    });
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
    sendActive(window, !window.isVisible() || window.isFocused());
  });
  window.on("focus", () => sendActive(window, true));
  window.on("blur", () => sendActive(window, false));
  window.on("focus", () => menus?.refresh());
  window.on("hide", () => menus?.refresh());
  window.on("closed", () => menus?.refresh());
  window.webContents.on("zoom-changed", zoomChanged);
  window.webContents.on("did-start-navigation", ({ isMainFrame, isSameDocument }) => {
    if (!isMainFrame || isSameDocument) return;
    relaunch.forget(window);
    settingsWindow?.lost(window);
  });
  window.on("move", placeButtons);
  window.on("resize", placeButtons);
  window.on("enter-full-screen", fullscreenChanged);
  window.on("leave-full-screen", fullscreenChanged);
  followSystem(window, placeButtons);

  if (code === undefined) servers.load(window, url);
  else if ("html" in code) servers.loadPage(window, code.html, {});
  else servers.loadPage(window, "code.html", code.query);

  return window;
}

async function chatFolder(chat: string): Promise<string | undefined> {
  const row = serverLink?.snapshot().rows.find(({ id }) => id === chat);

  if (row !== undefined) return row.folder;

  return (await serverLink?.connection.call("chats.read", { chat, brief: true }))?.chat.folder;
}

function appHidden(): boolean {
  return process.platform === "darwin" && app.isHidden();
}

function appWindows(): BrowserWindow[] {
  return BrowserWindow.getAllWindows().filter(
    (window) => codeWindows?.has(window) !== true && settingsWindow?.has(window) !== true,
  );
}

function openNyte(): void {
  const window = windowsInFront.front(appWindows());

  if (window === undefined) createWindow();
  else if (window.isVisible() || window.isMinimized()) revealWindow(window);
}

const general = generalSettingsStore(
  join(app.getPath("userData"), "general.json"),
  undefined,
  undefined,
  !existsSync(join(app.getPath("userData"), "Local Storage")),
);

let launched = false;

function openStartWindow(): void {
  const start = startWindow(
    general.get(),
    general.codeFolder(),
    (path) => statSync(path, { throwIfNoEntry: false })?.isDirectory() === true,
  );

  if (start.kind === "code" && codeWindows !== undefined) codeWindows.open(start.folder);
  else createWindow();
}

function findSettingsWindow(): BrowserWindow | undefined {
  return BrowserWindow.getAllWindows().find((each) => settingsWindow?.has(each) === true);
}

function openSettings(page?: string, from?: BrowserWindow): void {
  const window = findSettingsWindow();

  if (servers.turnSettings(from, window) && window !== undefined) settingsWindow?.lost(window);
  settingsWindow?.open(page);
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

function installStaged(staged: StagedBuild, openOptions: readonly string[] = []): void {
  quitting.comeBack(() =>
    installStagedBuild({
      staged,
      bundle: appBundle,
      stagedJson,
      quit: () => app.quit(),
      openOptions,
    }),
  );
}

const unsaved = keepUnsavedText({
  windows: () => BrowserWindow.getAllWindows().filter((each) => settingsWindow?.has(each) !== true),
  folder: join(app.getPath("userData"), "unsaved-text"),
});

const mayLeave = () => unsaved.keepWhile((question) => mayLoseText("Restart Nyte", question));

async function installOnceKept(staged: StagedBuild): Promise<void> {
  if (await mayLeave()) installStaged(staged);
}

const relaunch = relaunchWatch({
  notePath: quietLaunchPath,
  bundle: appBundle,
  enabled: () => general.get().installUpdates === true,
  windows: () => BrowserWindow.getAllWindows(),
  chatWindows: appWindows,
  isCodeWindow: (window) => codeWindows?.has(window) === true,
  browsing: () => browserPages?.chats() ?? [],
  downloading: () => browserHost?.surfaces.downloading() === true,
  server: () => serverLink?.snapshot(),
  staged: () => readStagedBuild(stagedJson),
  installStaged,
  comeBack: (quit) => quitting.comeBack(quit),
  updates: () => updates,
});

async function checkForUpdates(): Promise<ShellUpdateStatus> {
  await updatesReady.promise;
  const staged = readStagedBuild(stagedJson);

  if (staged !== undefined) {
    const commit = `${staged.source.commit.slice(0, 7)}${staged.source.dirty ? " with changes" : ""}`;
    const { response } = await dialog.showMessageBox({
      type: "info",
      message: `Nyte ${staged.version} is ready to install`,
      detail: `Built from ${commit}. Nyte applies server updates only when safe.`,
      buttons: ["Restart to Update", "Later"],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    });

    if (response === 0) await installOnceKept(staged);

    return { status: "available", version: staged.version };
  }
  await updates?.click();

  if (!app.isPackaged || updates === undefined) return { status: "unavailable" };
  const state = updates.state();

  return state.kind === "downloading" || state.kind === "ready" || state.kind === "installing"
    ? { status: "available", version: state.version }
    : { status: "idle" };
}

function shellUpdates(): ShellUpdates {
  const unavailable =
    updates === undefined
      ? "Updates didn't start. Restart Nyte to try again."
      : updates.unavailable;

  return updatesView({
    version: app.getVersion(),
    channel: updates?.channel() ?? "stable",
    state: updates?.state() ?? { kind: "idle" },
    unavailable,
    checkedAt: updates?.checkedAt(),
    staged: stagedBuild,
  });
}

async function settingsUpdates(): Promise<SettingsUpdates> {
  await updatesReady.promise;

  return {
    updates: shellUpdates,
    check: async () => updates?.check(),
    restart: async () => {
      await restartToUpdate({
        staged: () => readStagedBuild(stagedJson),
        installStaged: (staged) => void installOnceKept(staged),
        feedReady: () => updates?.state().kind === "ready",
        restartIntoFeed: async () => updates?.relaunch(),
      });
    },
    setChannel: async (channel) => updates?.setChannel(channel),
  };
}

const IDLE: ServerActivity = { runs: 0, jobs: 0 };

function serverActivity(link: ServerLink): Promise<ServerActivity> {
  const server = link.server();

  return server === undefined ? Promise.resolve(IDLE) : readActivity(server).catch(() => IDLE);
}

function controlledServer(): Promise<ServerCommand> {
  return (
    serverCommand ??
    Promise.reject(
      new Error("This copy of Nyte doesn't run its own server. Use nyte server instead."),
    )
  );
}

const updatingServer = serverUpdate({
  restart: async (mayLose) => restartServer(await controlledServer(), mayLose),
  changed: (update) => {
    broadcast(SHELL_CHANNELS.onServerUpdateChange, update);
    hostTray?.refresh();
  },
});

const settingsServer = serverForSettings({
  command: controlledServer,
  updating: updatingServer,
  mayInterrupt: serverQuestion(() => serverLink?.connection),
  mayLose: mayLoseText,
  start: async () => {
    await startup;

    return keepServer(controlledServer());
  },
  changed: () => hostTray?.refresh(),
});

let serverWork: Promise<ServerStart> | undefined;
let startup: Promise<void> | undefined;

function keepServer(command: Promise<ServerCommand>): Promise<ServerStart> {
  serverWork ??= (async () => {
    serverProcess = { starting: true, failed: false };
    hostTray?.refresh();
    const started = await command.then(ensureServer, (cause: unknown): ServerStart => ({
      kind: "failed",
      message: errorMessage(cause),
    }));

    if (started.kind === "failed") {
      console.error(`Couldn't start the Nyte server: ${started.message}`);
    }
    serverProcess = { starting: false, failed: started.kind === "failed" };
    if (started.kind === "running" && drifted(started.status)) {
      console.info(
        `The Nyte server runs ${started.status.version ?? "another version"} (build ${started.status.build ?? "unknown"}); this app's is build ${started.status.thisBuild}.`,
      );
      updatingServer.found(started.status, await bundledVersion(process.resourcesPath));
    }

    return started;
  })().finally(() => {
    serverWork = undefined;
    hostTray?.refresh();
  });

  return serverWork;
}

const replacesOldInstalls =
  stagesCli && process.platform === "darwin" && build === PACKAGED_BUILDS.production && !chosenHome;

async function settleCli(staged: string, started: ServerStart): Promise<void> {
  if (started.kind === "failed" || started.status.version === undefined) return;
  await adoptStagedCli(nyteHome, staged, await bundledVersion(process.resourcesPath), [
    stagedNyte(stages, started.status.version),
  ]);
}

async function startOwnServer(staged: Promise<string>): Promise<void> {
  const { command, runtimeRuns } = ownServer(staged, nyteHome);

  serverCommand = command;
  const started = await startServer({
    start: () => keepServer(command),
    oldHostRetired: replacesOldInstalls ? retireOldInstalls(command) : Promise.resolve(false),
    runtimeRuns,
    restartOnOwnRuntime: async () => {
      const own = { ...(await command), node: process.execPath };

      serverCommand = Promise.resolve(own);
      await replaceRuntime(own);
    },
  });

  await settleCli(await staged, started);
}

function followSnapshot(link: ServerLink): void {
  link.subscribe((snapshot) => {
    updatingServer.seen(snapshot.build);
    alerts.update(snapshot);
    hostTray?.refresh();
  });
}

function frontmostReadyWindow(): BrowserWindow | undefined {
  const focused = BrowserWindow.getFocusedWindow();

  if (focused !== null && readyWindows.has(focused)) return focused;

  return windowsInFront.front(appWindows().filter((window) => readyWindows.has(window)));
}

function comeForward(): void {
  const front =
    BrowserWindow.getFocusedWindow() ?? windowsInFront.front(settingsWindow?.openWindows() ?? []);

  if (front === undefined) {
    if (launched) openStartWindow();
  } else if (front.isVisible() || front.isMinimized()) {
    revealWindow(front);
  }
}

function revealWindow(window: BrowserWindow): void {
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

function sendToNyte(channel: string, value: string): void {
  const window = frontmostReadyWindow();

  if (window === undefined) {
    unsent = [channel, value];
    if (!appWindows().some(servers.showsHere)) createWindow();

    return;
  }
  revealWindow(window);
  window.webContents.send(channel, value);
}

function openChat(id: string): void {
  app.focus({ steal: true });
  sendToNyte(SHELL_CHANNELS.onNotificationClick, id);
}

function showAbout(): void {
  const focused = BrowserWindow.getFocusedWindow();

  if (focused === null) sendToNyte(SHELL_CHANNELS.onMenuCommand, "about");
  else focused.webContents.send(SHELL_CHANNELS.onMenuCommand, "about");
}

const openWith = createOpenWith({
  route: () => general.get().openIn,
  send: (item) => {
    const target = frontmostReadyWindow();

    if (target === undefined) return false;
    revealWindow(target);
    target.webContents.send(SHELL_CHANNELS.onOpenFolder, item.folder, item.file);

    return true;
  },
  open: () => {
    if (launched && !appWindows().some(servers.showsHere)) createWindow();
  },
  code: (item) => {
    if (!launched || codeWindows === undefined) return false;
    if (item.file === undefined) codeWindows.open(item.folder);
    else codeWindows.openFile(item.file);

    return true;
  },
  failed: (path, message) => dialog.showErrorBox(`Couldn't open ${basename(path)}`, message),
});

app.on("open-file", (event, path) => {
  event.preventDefault();
  openWith.add(path);
});

function hideWindows(): void {
  if (process.platform === "darwin") app.hide();
  else for (const window of BrowserWindow.getAllWindows()) window.hide();
}

function showWindows(): void {
  if (process.platform === "darwin") app.show();
  else for (const window of BrowserWindow.getAllWindows()) window.show();
}

async function mayQuit(question: string): Promise<boolean> {
  showWindows();
  const may = await mayLoseText("Quit Nyte", question);

  if (may) hideWindows();

  return may;
}

async function stopForQuit(): Promise<boolean> {
  if (stagedCli === undefined) return true;

  try {
    await startup;
    await serverWork;

    return await stopKeeping(await controlledServer(), "stop", mayQuit);
  } catch (cause) {
    dialog.showErrorBox("Couldn't stop the Nyte server", errorMessage(cause));

    return true;
  }
}

const mayStopWork = serverQuestion(() => serverLink?.server());
const quitting = quitWithServer({
  stopServer: async () => {
    if (stagedCli !== undefined && !(await mayStopWork("quit", null))) return false;
    updates?.callOff();
    hideWindows();

    return unsaved.keepWhile(mayQuit, stopForQuit);
  },
  failed: (cause) => {
    showWindows();
    dialog.showErrorBox("Couldn't quit Nyte", errorMessage(cause));
  },
  installUpdate: async () => updates?.installOnQuit(),
  quit: () => app.quit(),
});

app.on("before-quit", (event) => {
  if (quitting.holds()) event.preventDefault();
});

const theme = themeSource(join(app.getPath("userData"), "theme"));

const stagedCli =
  firstCopy && stagesCli ? stageCli({ resources: process.resourcesPath, stages }) : undefined;

if (stagedCli !== undefined) {
  startup = startOwnServer(stagedCli).catch((cause: unknown) =>
    console.error("Couldn't stage the nyte command", cause),
  );
}

void Promise.all([app.whenReady(), earlyProxy]).then(async ([, startedProxy]) => {
  localProxy = startedProxy;
  if (startedProxy !== undefined) await frontend.start();
  nativeTheme.themeSource = theme.kept;

  followDockIcon(general);

  unregisterOsVerbs = registerOsVerbs({
    createWindow,
    checkForUpdates,
    getAppInfo,
    keepTheme: (chosen) => theme.keep(chosen),
    onWindowReady: (window) => {
      windowPresenters.get(window)?.();
      codeWindows?.ready(window);
      settingsWindow?.ready(window);
      if (settingsWindow?.has(window) === true) return;
      settingsWindow?.warmSoon();
      if (codeWindows?.has(window) === true || !servers.showsHere(window)) return;
      readyWindows.add(window);
      openWith.ready();
      if (unsent !== undefined) window.webContents.send(...unsent);
      unsent = undefined;
    },
    onUnsaved: (window, unsaved) => relaunch.setUnsaved(window, unsaved),
    onZoomUpdated: (window, factor) => {
      placeWindowButtons(window);
      sendZoom(window, factor);
      browserHost?.surfaces.windowZoomed(window);
    },
    openSettings,
  });
  unsaved.handOut();
  unregisterSettingsVerbs = registerSettingsVerbs({
    frontend: (window) =>
      localProxy !== undefined && settingsWindow?.has(window) ? frontend : undefined,
    general,
    defaultApp: createDefaultApp({ platform: process.platform, bundleId: build?.appId }),
    updates: settingsUpdates,
    server: settingsServer,
    openNyte,
  });

  stagedBuild = readStagedBuild(stagedJson);
  stopWatchingStaged = watchStagedBuild(stagedJson, (staged) => {
    stagedBuild = staged;
    updates?.relabel();
    broadcast(SHELL_CHANNELS.onUpdatesChange, shellUpdates());
  });

  codeWindows = startCodeWindows({
    create: (start) => createWindow(undefined, undefined, start),
    findOrigin: servers.findOrigin,
    openNyte: (chat, from) => {
      if (from !== undefined && !servers.showsHere(from)) servers.openNyte(from, chat);
      else if (chat === undefined) openNyte();
      else openChat(chat);
    },
    onFolder: (folder) => general.keepCodeFolder(folder),
  });
  settingsWindow = warmSettings({
    boundsPath: join(app.getPath("userData"), "settings-window.json"),
    create: (start) => createWindow(undefined, undefined, start),
  });
  browserHost = startBrowserHost(localProxy);
  browserPages =
    process.env["NYTE_DISABLE_BROWSER_SERVICE"] === "1"
      ? undefined
      : agentBrowserPages({ nyteHome, surfaces: browserHost.surfaces, folder: chatFolder });

  const link = followServer(
    socketPath,
    browserPages === undefined ? {} : { browser: { "browser.act": browserPages.act } },
  );

  serverLink = link;
  followSnapshot(link);
  unsaved.follow(link.connection);
  reviveServer(link.connection, {
    crashed: async () =>
      serverCommand !== undefined && serverCrashed(await serverCommand, socketPath),
    start: () =>
      updatingServer.state().kind !== "restarting" && void keepServer(controlledServer()),
    quitting: () => quitting.going(),
  });

  guardAppSession(session.defaultSession);
  if (localProxy !== undefined) {
    const proxyHere = localProxy;

    servers.start({
      hostsFile: join(nyteHome, "hosts.json"),
      renderers: frontend,
      here: () => ({ connection: link.connection, proxy: proxyHere }),
    });
  }

  launched = true;
  const quiet = takeQuietLaunch(quietLaunchPath, {
    hidden: appHidden(),
    workAreas: screen.getAllDisplays().map((display) => display.workArea),
  });

  if (openWith.asked()) openWith.ready();
  else if (quiet === undefined) openStartWindow();
  else if (quiet.window !== undefined) createWindow(undefined, undefined, undefined, quiet.window);

  const { updateItems } = (menus = startWindowMenus({
    name: app.getName(),
    frontend: localProxy === undefined ? undefined : frontendMenu(frontend),
    about: showAbout,
    checkForUpdates: () => void checkForUpdates(),
    openSettings,
    openLink: openExternalLink,
    app: {
      dispatch: (command) => sendToNyte(SHELL_CHANNELS.onMenuCommand, command),
      newWindow: () => void createWindow(BrowserWindow.getFocusedWindow() ?? undefined),
      ...(stagedCli === undefined
        ? {}
        : { installCli: () => void installStagedCli(homedir(), nyteHome, stagedCli) }),
    },
    code: { openNyte, zoom: zoomFocused },
    codeWindows,
    settingsWindow,
    windowsInFront,
  }));

  void (async () => {
    updates = await registerUpdates({
      items: updateItems,
      staged: () => stagedBuild !== undefined,
      activity: () => serverActivity(link),
      mayLeave,
      comeBack: quitting.comeBack,
      publish: (state) => broadcast(SHELL_CHANNELS.onUpdatesChange, { ...shellUpdates(), state }),
      publishChannel: (channel) =>
        broadcast(SHELL_CHANNELS.onUpdatesChange, { ...shellUpdates(), channel }),
    }).catch((cause: unknown) => {
      console.error("Couldn't set up updates", cause);

      return undefined;
    });

    updatesReady.resolve();
    relaunch.start();
  })();

  if (process.platform === "darwin") {
    hostTray = followHostTray(general, {
      link,
      process: () => ({
        ...serverProcess,
        starting: serverProcess.starting || updatingServer.state().kind === "restarting",
        stale: updatingServer.state().kind === "available",
      }),
      ...(stagedCli === undefined ? {} : { start: () => void keepServer(controlledServer()) }),
      checkForUpdates: () => void checkForUpdates(),
      updateState: () => updates?.state() ?? { kind: "idle" },
      staged: () => stagedBuild !== undefined,
      openApp: () => {
        app.focus({ steal: true });
        const window = windowsInFront.front(appWindows());

        if (window === undefined) createWindow();
        else revealWindow(window);
      },
      openChat,
      openSettings: () => {
        app.focus({ steal: true });
        openSettings();
      },
    });
  }
});

app.on("will-quit", () => {
  relaunch.stop();
  if (app.isReady()) session.defaultSession.flushStorageData();
  serverLink?.stop();
  serverLink = undefined;
  browserPages?.releaseAll();
  browserPages = undefined;
  browserHost?.stop();
  browserHost = undefined;
  frontend.stop();
  servers.stop();
  void localProxy?.close();
  localProxy = undefined;
  unregisterOsVerbs?.();
  unregisterOsVerbs = undefined;
  unregisterSettingsVerbs?.();
  unregisterSettingsVerbs = undefined;
  stopWatchingStaged?.();
  stopWatchingStaged = undefined;
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("activate", () => {
  void app.whenReady().then(() => {
    if (
      launched &&
      BrowserWindow.getAllWindows().every((window) => settingsWindow?.has(window) === true)
    ) {
      openStartWindow();
    }
  });
});
