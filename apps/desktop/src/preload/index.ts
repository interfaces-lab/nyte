import { contextBridge, ipcRenderer, webUtils } from "electron";
import type { IpcRendererEvent } from "electron";
import { KEPT_TEXT_CHANNEL, SHELL_CHANNELS } from "../shared/bridge-contract.ts";
import type {
  ShellBridge,
  ShellFrontend,
  ShellGeneralSettings,
  ShellKeptText,
  ShellMenuCommand,
  ShellServerUpdate,
  ShellUpdates,
} from "../shared/bridge-contract.ts";
import "./browser-bridge.ts";
import "./code-bridge.ts";
import { onAnotherHost } from "./hosts-bridge.ts";

// WARNING: a page that is still loading has to answer too, or a quit asks about it.
let tellKeptText: () => readonly ShellKeptText[] = () => [];

ipcRenderer.on(SHELL_CHANNELS.onKeptTextAsk, (_event, ask: number) =>
  ipcRenderer.send(KEPT_TEXT_CHANNEL, ask, tellKeptText()),
);

const shell: ShellBridge = {
  platform: process.platform,
  pickFolder: (defaultPath) => ipcRenderer.invoke(SHELL_CHANNELS.pickFolder, defaultPath),
  pathForFile: (file) => webUtils.getPathForFile(file),
  openExternal: (url) => ipcRenderer.invoke(SHELL_CHANNELS.openExternal, url),
  revealInFolder: (path) => ipcRenderer.invoke(SHELL_CHANNELS.revealInFolder, path),
  openPath: (path) => ipcRenderer.invoke(SHELL_CHANNELS.openPath, path),
  setTheme: (theme) => ipcRenderer.invoke(SHELL_CHANNELS.setTheme, theme),
  newWindow: (url) => ipcRenderer.invoke(SHELL_CHANNELS.newWindow, url),
  setWindowTitle: (title) => ipcRenderer.send(SHELL_CHANNELS.setWindowTitle, title),
  windowReady: () => ipcRenderer.send(SHELL_CHANNELS.windowReady),
  setUnsaved: (unsaved) => ipcRenderer.send(SHELL_CHANNELS.setUnsaved, unsaved),
  setMenuState: (state) => ipcRenderer.send(SHELL_CHANNELS.setMenuState, state),
  onKeptTextAsk: (answer) => {
    tellKeptText = answer;

    return () => {
      tellKeptText = () => [];
    };
  },
  keptTexts: () => ipcRenderer.invoke(SHELL_CHANNELS.keptTexts),
  dropKeptText: (id) => ipcRenderer.invoke(SHELL_CHANNELS.dropKeptText, id),
  setAsideText: (text) => ipcRenderer.invoke(SHELL_CHANNELS.setAsideText, text),
  onFullscreenChange: (listener) => {
    const forward = (_event: IpcRendererEvent, fullscreen: boolean): void => listener(fullscreen);

    ipcRenderer.on(SHELL_CHANNELS.onFullscreenChange, forward);

    return () => ipcRenderer.off(SHELL_CHANNELS.onFullscreenChange, forward);
  },
  onActiveChange: (listener) => {
    const forward = (_event: IpcRendererEvent, active: boolean): void => listener(active);

    ipcRenderer.on(SHELL_CHANNELS.onActiveChange, forward);

    return () => ipcRenderer.off(SHELL_CHANNELS.onActiveChange, forward);
  },
  getZoom: () => ipcRenderer.invoke(SHELL_CHANNELS.getZoom),
  setZoom: (factor) => ipcRenderer.invoke(SHELL_CHANNELS.setZoom, factor),
  resetZoom: () => ipcRenderer.invoke(SHELL_CHANNELS.resetZoom),
  onZoomChange: (listener) => {
    const forward = (_event: IpcRendererEvent, factor: number): void => listener(factor);

    ipcRenderer.on(SHELL_CHANNELS.onZoomChange, forward);

    return () => ipcRenderer.off(SHELL_CHANNELS.onZoomChange, forward);
  },
  notify: (input) => ipcRenderer.invoke(SHELL_CHANNELS.notify, input),
  onNotificationClick: (listener) => {
    const forward = (_event: IpcRendererEvent, chat: string): void => listener(chat);

    ipcRenderer.on(SHELL_CHANNELS.onNotificationClick, forward);

    return () => ipcRenderer.off(SHELL_CHANNELS.onNotificationClick, forward);
  },
  onMenuCommand: (listener) => {
    const forward = (_event: IpcRendererEvent, command: ShellMenuCommand): void =>
      listener(command);

    ipcRenderer.on(SHELL_CHANNELS.onMenuCommand, forward);

    return () => ipcRenderer.off(SHELL_CHANNELS.onMenuCommand, forward);
  },
  onOpenFolder: (listener) => {
    const forward = (_event: IpcRendererEvent, folder: string, file?: string): void =>
      listener(folder, file);

    ipcRenderer.on(SHELL_CHANNELS.onOpenFolder, forward);

    return () => ipcRenderer.off(SHELL_CHANNELS.onOpenFolder, forward);
  },
  openSettings: (page) => ipcRenderer.send(SHELL_CHANNELS.openSettings, page),
  onSettingsOpen: (listener) => {
    const forward = (_event: IpcRendererEvent, page?: string): void => listener(page);

    ipcRenderer.on(SHELL_CHANNELS.onSettingsOpen, forward);

    return () => ipcRenderer.off(SHELL_CHANNELS.onSettingsOpen, forward);
  },
  onSettingsClose: (listener) => {
    const forward = (): void => listener();

    ipcRenderer.on(SHELL_CHANNELS.onSettingsClose, forward);

    return () => ipcRenderer.off(SHELL_CHANNELS.onSettingsClose, forward);
  },
  getAppInfo: () => ipcRenderer.invoke(SHELL_CHANNELS.getAppInfo),
  checkForUpdates: () => ipcRenderer.invoke(SHELL_CHANNELS.checkForUpdates),
  getGeneralSettings: () => ipcRenderer.invoke(SHELL_CHANNELS.getGeneralSettings),
  setGeneralSettings: (change) => ipcRenderer.invoke(SHELL_CHANNELS.setGeneralSettings, change),
  onGeneralSettingsChange: (listener) => {
    const forward = (_event: IpcRendererEvent, settings: ShellGeneralSettings): void =>
      listener(settings);

    ipcRenderer.on(SHELL_CHANNELS.onGeneralSettingsChange, forward);

    return () => ipcRenderer.off(SHELL_CHANNELS.onGeneralSettingsChange, forward);
  },
  getDefaultApp: () => ipcRenderer.invoke(SHELL_CHANNELS.getDefaultApp),
  getFrontend: () => ipcRenderer.invoke(SHELL_CHANNELS.getFrontend),
  setFrontend: (frontend) => ipcRenderer.invoke(SHELL_CHANNELS.setFrontend, frontend),
  onFrontendChange: (listener) => {
    const forward = (_event: IpcRendererEvent, frontend: ShellFrontend): void => listener(frontend);

    ipcRenderer.on(SHELL_CHANNELS.onFrontendChange, forward);

    return () => ipcRenderer.off(SHELL_CHANNELS.onFrontendChange, forward);
  },
  makeDefaultApp: () => ipcRenderer.invoke(SHELL_CHANNELS.makeDefaultApp),
  getUpdates: () => ipcRenderer.invoke(SHELL_CHANNELS.getUpdates),
  findUpdate: () => ipcRenderer.invoke(SHELL_CHANNELS.findUpdate),
  restartToUpdate: () => ipcRenderer.invoke(SHELL_CHANNELS.restartToUpdate),
  setUpdateChannel: (channel) => ipcRenderer.invoke(SHELL_CHANNELS.setUpdateChannel, channel),
  onUpdatesChange: (listener) => {
    const forward = (_event: IpcRendererEvent, updates: ShellUpdates): void => listener(updates);

    ipcRenderer.on(SHELL_CHANNELS.onUpdatesChange, forward);

    return () => ipcRenderer.off(SHELL_CHANNELS.onUpdatesChange, forward);
  },
  listFonts: () => ipcRenderer.invoke(SHELL_CHANNELS.listFonts),
  getAccentColor: () => ipcRenderer.invoke(SHELL_CHANNELS.getAccentColor),
  onAccentColorChange: (listener) => {
    const forward = (_event: IpcRendererEvent, color: string | null): void => listener(color);

    ipcRenderer.on(SHELL_CHANNELS.onAccentColorChange, forward);

    return () => ipcRenderer.off(SHELL_CHANNELS.onAccentColorChange, forward);
  },
  findServer: () => ipcRenderer.invoke(SHELL_CHANNELS.findServer),
  getServerUpdate: () => ipcRenderer.invoke(SHELL_CHANNELS.getServerUpdate),
  onServerUpdateChange: (listener) => {
    const forward = (_event: IpcRendererEvent, update: ShellServerUpdate): void => listener(update);

    ipcRenderer.on(SHELL_CHANNELS.onServerUpdateChange, forward);

    return () => ipcRenderer.off(SHELL_CHANNELS.onServerUpdateChange, forward);
  },
  restartServer: () => ipcRenderer.invoke(SHELL_CHANNELS.restartServer),
  restartOnboarding: () => ipcRenderer.invoke(SHELL_CHANNELS.restartOnboarding),
  stopServer: () => ipcRenderer.invoke(SHELL_CHANNELS.stopServer),
  startServer: () => ipcRenderer.invoke(SHELL_CHANNELS.startServer),
};

const elsewhere: Partial<ShellBridge> = {
  pathForFile: () => "",
  findServer: () => Promise.resolve({ unresponsive: true }),
  getServerUpdate: () => Promise.resolve({ kind: "current" }),
  onServerUpdateChange: () => () => undefined,
  restartServer: () => Promise.reject(new Error("Update Nyte on the host itself.")),
  stopServer: () => Promise.reject(new Error("Stop the server on the host itself.")),
  startServer: () => Promise.reject(new Error("Start the server on the host itself.")),
};

contextBridge.exposeInMainWorld("nyteShell", onAnotherHost ? { ...shell, ...elsewhere } : shell);
