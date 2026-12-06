import { contextBridge, ipcRenderer, webFrame, webUtils } from "electron";
import { APP_MENU_COMMAND_CHANNEL, APP_MENU_READY_CHANNEL } from "../shared/app-menu.ts";
import type {
  AppMenuCommand,
  BrowserFocusMessage,
  BrowserShownMessage,
  HostEvent,
} from "@nyte-ai/app/contract/bridge.ts";
import {
  APPS_ARGUMENT,
  BROWSER_FOCUS_CHANNEL,
  BROWSER_SHOWN_CHANNEL,
  CALL_CHANNEL,
  CANVAS_SHELL_ARGUMENT,
  HOST_EVENT_CHANNEL,
  HOST_PORT_CHANNEL,
  LAUNCH_WINDOWS_ARGUMENT,
  MACHINE_NAME_ARGUMENT,
  TERMINAL_NOTIFICATION_CHANNEL,
  THEME_PREFERENCE_CHANNEL,
  UNSAVED_EDITS_CHANNEL,
  VIEWING_CHANNEL,
  WINDOW_CLOSE_CHANNEL,
  WINDOW_FULLSCREEN_CHANNEL,
  WINDOW_APP_ARGUMENT,
  WINDOW_ID_ARGUMENT,
  WINDOW_OPEN_ARGUMENT,
  WINDOW_PAINTED_CHANNEL,
  WINDOW_WORKSPACE_CHANNEL,
  WINDOW_ZOOM_CHANNEL,
} from "../shared/ipc.ts";
import type {
  CallInput,
  CallOutput,
  CallPath,
  CallReplyFor,
  DesktopBridge,
} from "../shared/ipc.ts";
import { bridgeError } from "@nyte-ai/app/contract/errors.ts";
import { DESKTOP_APPS, parseDesktopApp } from "@nyte-ai/app/contract/desktop-app.ts";

function call<P extends CallPath>(
  path: P,
): (...input: [CallInput<P>] extends [undefined] ? [] : [CallInput<P>]) => Promise<CallOutput<P>> {
  return async (...[input]): Promise<CallOutput<P>> => {
    const result: CallReplyFor<P> = await ipcRenderer.invoke(CALL_CHANNEL, { path, input });

    if (!result.ok) throw bridgeError(result.error);

    return result.value;
  };
}

function argumentValue(name: string): string | undefined {
  return process.argv.find((argument) => argument.startsWith(`${name}=`))?.slice(name.length + 1);
}

const canvasShell = argumentValue(CANVAS_SHELL_ARGUMENT);

const windowId = argumentValue(WINDOW_ID_ARGUMENT);

if (windowId === undefined) throw new Error("The main process names every window it opens.");

const launchWindows = argumentValue(LAUNCH_WINDOWS_ARGUMENT);

const offered = argumentValue(APPS_ARGUMENT)?.split(",") ?? [];

const bridge = {
  clientSurface: "desktop",
  apps: DESKTOP_APPS.filter((app) => offered.includes(app)),
  platform: process.platform,
  machineName: argumentValue(MACHINE_NAME_ARGUMENT),
  window: {
    id: windowId,
    app: parseDesktopApp(argumentValue(WINDOW_APP_ARGUMENT)),
    launch:
      launchWindows === undefined
        ? undefined
        : { windowIds: launchWindows.split(",").filter((id) => id !== "") },
    open: argumentValue(WINDOW_OPEN_ARGUMENT),
    reloaded: performance
      .getEntriesByType("navigation")
      .some((entry) => entry instanceof PerformanceNavigationTiming && entry.type === "reload"),
  },
  windowPainted: () => ipcRenderer.send(WINDOW_PAINTED_CHANNEL),
  ...(canvasShell === undefined ? {} : { canvasShell }),
  host: {
    onMenuCommand(listener: (command: AppMenuCommand) => void) {
      const wrapped = (_event: unknown, command: AppMenuCommand): void => listener(command);
      ipcRenderer.on(APP_MENU_COMMAND_CHANNEL, wrapped);
      ipcRenderer.send(APP_MENU_READY_CHANNEL);

      return () => ipcRenderer.removeListener(APP_MENU_COMMAND_CHANNEL, wrapped);
    },
    setThemePreference: (preference) => ipcRenderer.send(THEME_PREFERENCE_CHANNEL, preference),
    openPort: (nonce: string) => ipcRenderer.send(HOST_PORT_CHANNEL, nonce),
    endpoint: call("host.endpoint"),
    restore: call("host.restore"),
    fonts: call("host.fonts"),
    openWorkspace: call("host.openWorkspace"),
    registerWorkspace: call("host.registerWorkspace"),
    pickWorkspace: call("host.pickWorkspace"),
    pickFolder: call("host.pickFolder"),
    updates: {
      state: call("host.updates.state"),
      check: call("host.updates.check"),
      channel: call("host.updates.channel"),
      setChannel: call("host.updates.setChannel"),
    },
    hostProcess: {
      state: call("host.hostProcess.state"),
      confirm: call("host.hostProcess.confirm"),
      start: call("host.hostProcess.start"),
    },
    bundledCli: call("host.bundledCli"),
    server: {
      state: call("host.server.state"),
      connect: call("host.server.connect"),
      disconnect: call("host.server.disconnect"),
    },
    openExternal: call("host.openExternal"),
    confirmExternal: call("host.confirmExternal"),
    revealPath: call("host.revealPath"),
    openInBrowser: call("host.openInBrowser"),
    openPluginsFolder: call("host.openPluginsFolder"),
    pathForFile: (file: File) => webUtils.getPathForFile(file),
    contextMenu: call("host.contextMenu"),
    browser: {
      open: call("host.browser.open"),
      navigate: call("host.browser.navigate"),
      menu: call("host.browser.menu"),
      perform: call("host.browser.perform"),
      close: call("host.browser.close"),
      captureFrame: call("host.browser.captureFrame"),
      design: call("host.browser.design"),
      find: call("host.browser.find"),
      cancelDownload: call("host.browser.cancelDownload"),
      login: call("host.browser.login"),
      history: call("host.browser.history"),
      forgetHistory: call("host.browser.forgetHistory"),
      setFocus: (message: BrowserFocusMessage) => ipcRenderer.send(BROWSER_FOCUS_CHANNEL, message),
      guests: call("host.browser.guests"),
      attach: call("host.browser.attach"),
      setShown: (message: BrowserShownMessage) => ipcRenderer.send(BROWSER_SHOWN_CHANNEL, message),
      setEntered: call("host.browser.setEntered"),
    },
    attention: {
      viewing: (session) => ipcRenderer.send(VIEWING_CHANNEL, session),
      notify: (input) => ipcRenderer.send(TERMINAL_NOTIFICATION_CHANNEL, input),
    },
    setUnsavedEdits: (held) => ipcRenderer.send(UNSAVED_EDITS_CHANNEL, held),
    setWorkspace: (workspace) => ipcRenderer.send(WINDOW_WORKSPACE_CHANNEL, workspace),
    closeWindow: () => ipcRenderer.send(WINDOW_CLOSE_CHANNEL),
    switchApp: call("host.switchApp"),
    openSettings: call("host.openSettings"),
    onEvent(listener: (event: HostEvent) => void) {
      const wrapped = (_event: unknown, event: HostEvent): void => listener(event);
      ipcRenderer.on(HOST_EVENT_CHANNEL, wrapped);

      return () => ipcRenderer.removeListener(HOST_EVENT_CHANNEL, wrapped);
    },
  },
} satisfies DesktopBridge;

contextBridge.exposeInMainWorld("nyte", bridge);

ipcRenderer.on(HOST_PORT_CHANNEL, (event, nonce: string) =>
  window.postMessage({ channel: HOST_PORT_CHANNEL, nonce }, "*", event.ports),
);

let windowZoomFactor: number | undefined;

function syncWindowZoom(): void {
  const zoomFactor = webFrame.getZoomFactor();

  if (zoomFactor === windowZoomFactor) return;
  windowZoomFactor = zoomFactor;
  document.documentElement.style.setProperty("--nyte-window-zoom", String(zoomFactor));
  ipcRenderer.send(WINDOW_ZOOM_CHANNEL);
}

window.addEventListener("resize", syncWindowZoom);

ipcRenderer.on(WINDOW_FULLSCREEN_CHANNEL, (_event, fullscreen: boolean) =>
  document.documentElement.toggleAttribute("data-fullscreen", fullscreen),
);

window.addEventListener(
  "DOMContentLoaded",
  () => {
    document.documentElement.dataset["platform"] = process.platform;
    syncWindowZoom();
  },
  { once: true },
);
