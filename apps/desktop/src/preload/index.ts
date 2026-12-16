import { contextBridge, ipcRenderer, webUtils } from "electron";
import type { IpcRendererEvent } from "electron";
import { SHELL_CHANNELS } from "../shared/bridge-contract.ts";
import type { ShellBridge, ShellMenuCommand } from "../shared/bridge-contract.ts";
import "./browser-bridge.ts";
import "./canvas-preview.ts";
import "./code-bridge.ts";

const shell: ShellBridge = {
  platform: process.platform,
  pickFolder: (defaultPath) => ipcRenderer.invoke(SHELL_CHANNELS.pickFolder, defaultPath),
  pathForFile: (file) => webUtils.getPathForFile(file),
  openExternal: (url) => ipcRenderer.invoke(SHELL_CHANNELS.openExternal, url),
  revealInFolder: (path) => ipcRenderer.invoke(SHELL_CHANNELS.revealInFolder, path),
  setTheme: (theme) => ipcRenderer.invoke(SHELL_CHANNELS.setTheme, theme),
  newWindow: (url) => ipcRenderer.invoke(SHELL_CHANNELS.newWindow, url),
  setWindowTitle: (title) => ipcRenderer.send(SHELL_CHANNELS.setWindowTitle, title),
  windowReady: () => ipcRenderer.send(SHELL_CHANNELS.windowReady),
  onFullscreenChange: (listener) => {
    const forward = (_event: IpcRendererEvent, fullscreen: boolean): void => listener(fullscreen);

    ipcRenderer.on(SHELL_CHANNELS.onFullscreenChange, forward);

    return () => ipcRenderer.off(SHELL_CHANNELS.onFullscreenChange, forward);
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
    const forward = (_event: IpcRendererEvent, folder: string): void => listener(folder);

    ipcRenderer.on(SHELL_CHANNELS.onOpenFolder, forward);

    return () => ipcRenderer.off(SHELL_CHANNELS.onOpenFolder, forward);
  },
  getAppInfo: () => ipcRenderer.invoke(SHELL_CHANNELS.getAppInfo),
  checkForUpdates: () => ipcRenderer.invoke(SHELL_CHANNELS.checkForUpdates),
  listFonts: () => ipcRenderer.invoke(SHELL_CHANNELS.listFonts),
  writeClipboardText: (text) => ipcRenderer.invoke(SHELL_CHANNELS.writeClipboardText, text),
};

contextBridge.exposeInMainWorld("nyteShell", shell);
