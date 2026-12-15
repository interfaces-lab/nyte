import { contextBridge, ipcRenderer, webUtils } from "electron";
import type { IpcRendererEvent } from "electron";
import {
  parseShellAppInfo,
  parseShellFontCatalog,
  parseShellLaunchAgentStatus,
  parseShellMenuCommand,
  parseShellResolvedTheme,
  parseShellThemeState,
  parseShellUpdateStatus,
  SHELL_CHANNELS,
} from "../shared/bridge-contract.ts";
import type {
  ShellBridge,
  ShellContextMenuItem,
  ShellMenuCommand,
  ShellNotification,
  ShellPickFilesOptions,
  ShellResolvedTheme,
  ShellTheme,
} from "../shared/bridge-contract.ts";
import "./browser-bridge.ts";
import "./canvas-preview.ts";
import "./code-bridge.ts";

async function invokeUnknown(channel: string, ...args: readonly unknown[]): Promise<unknown> {
  return ipcRenderer.invoke(channel, ...args);
}

const bridge: ShellBridge = {
  platform: process.platform,

  async pickFolder(defaultPath?: string) {
    const result = await invokeUnknown(SHELL_CHANNELS.pickFolder, defaultPath);

    return typeof result === "string" ? result : null;
  },

  async pickFiles(options?: ShellPickFilesOptions) {
    const result = await invokeUnknown(SHELL_CHANNELS.pickFiles, options);

    if (!Array.isArray(result)) return [];

    return result.filter((entry): entry is string => typeof entry === "string");
  },

  pathForFile: (file: File) => webUtils.getPathForFile(file),

  async openExternal(url: string) {
    await invokeUnknown(SHELL_CHANNELS.openExternal, url);
  },

  async revealInFolder(path: string) {
    await invokeUnknown(SHELL_CHANNELS.revealInFolder, path);
  },

  async openPath(path: string) {
    await invokeUnknown(SHELL_CHANNELS.openPath, path);
  },

  async showContextMenu(items: readonly ShellContextMenuItem[], x?: number, y?: number) {
    const result = await invokeUnknown(SHELL_CHANNELS.showContextMenu, items, x, y);

    return typeof result === "string" ? result : null;
  },

  async readClipboardText() {
    const result = await invokeUnknown(SHELL_CHANNELS.readClipboardText);

    return typeof result === "string" ? result : "";
  },

  async writeClipboardText(text: string) {
    await invokeUnknown(SHELL_CHANNELS.writeClipboardText, text);
  },

  async getTheme() {
    const parsed = parseShellThemeState(await invokeUnknown(SHELL_CHANNELS.getTheme));

    return parsed ?? { preference: "system", resolved: "light" };
  },

  async setTheme(theme: ShellTheme) {
    await invokeUnknown(SHELL_CHANNELS.setTheme, theme);
  },

  onThemeChange(listener: (resolved: ShellResolvedTheme) => void) {
    const wrapped = (_event: IpcRendererEvent, payload: unknown): void => {
      const resolved = parseShellResolvedTheme(payload);

      if (resolved !== undefined) listener(resolved);
    };

    ipcRenderer.on(SHELL_CHANNELS.onThemeChange, wrapped);

    return () => {
      ipcRenderer.removeListener(SHELL_CHANNELS.onThemeChange, wrapped);
    };
  },

  async newWindow(url?: string) {
    await invokeUnknown(SHELL_CHANNELS.newWindow, url);
  },

  closeWindow() {
    ipcRenderer.send(SHELL_CHANNELS.closeWindow);
  },

  minimizeWindow() {
    ipcRenderer.send(SHELL_CHANNELS.minimizeWindow);
  },

  toggleMaximizeWindow() {
    ipcRenderer.send(SHELL_CHANNELS.toggleMaximizeWindow);
  },

  focusWindow() {
    ipcRenderer.send(SHELL_CHANNELS.focusWindow);
  },

  setWindowTitle(title: string) {
    ipcRenderer.send(SHELL_CHANNELS.setWindowTitle, title);
  },

  startWindowDrag() {
    ipcRenderer.send(SHELL_CHANNELS.startWindowDrag);
  },

  windowReady() {
    ipcRenderer.send(SHELL_CHANNELS.windowReady);
  },

  onFullscreenChange(listener: (fullscreen: boolean) => void) {
    const wrapped = (_event: IpcRendererEvent, payload: unknown): void => {
      if (typeof payload === "boolean") listener(payload);
    };

    ipcRenderer.on(SHELL_CHANNELS.onFullscreenChange, wrapped);

    return () => {
      ipcRenderer.removeListener(SHELL_CHANNELS.onFullscreenChange, wrapped);
    };
  },

  async newTab(url?: string) {
    await invokeUnknown(SHELL_CHANNELS.newTab, url);
  },

  async getZoom() {
    const result = await invokeUnknown(SHELL_CHANNELS.getZoom);

    return typeof result === "number" ? result : 1;
  },

  async setZoom(factor: number) {
    await invokeUnknown(SHELL_CHANNELS.setZoom, factor);
  },

  async resetZoom() {
    await invokeUnknown(SHELL_CHANNELS.resetZoom);
  },

  onZoomChange(listener: (factor: number) => void) {
    const wrapped = (_event: IpcRendererEvent, payload: unknown): void => {
      if (typeof payload === "number") listener(payload);
    };

    ipcRenderer.on(SHELL_CHANNELS.onZoomChange, wrapped);

    return () => {
      ipcRenderer.removeListener(SHELL_CHANNELS.onZoomChange, wrapped);
    };
  },

  async notify(input: ShellNotification) {
    await invokeUnknown(SHELL_CHANNELS.notify, input);
  },

  onNotificationClick(listener: (chatId: string) => void) {
    const wrapped = (_event: IpcRendererEvent, payload: unknown): void => {
      if (typeof payload === "string") listener(payload);
    };

    ipcRenderer.on(SHELL_CHANNELS.onNotificationClick, wrapped);

    return () => {
      ipcRenderer.removeListener(SHELL_CHANNELS.onNotificationClick, wrapped);
    };
  },

  onMenuCommand(listener: (command: ShellMenuCommand) => void) {
    const wrapped = (_event: IpcRendererEvent, payload: unknown): void => {
      const command = parseShellMenuCommand(payload);

      if (command !== undefined) listener(command);
    };

    ipcRenderer.on(SHELL_CHANNELS.onMenuCommand, wrapped);

    return () => {
      ipcRenderer.removeListener(SHELL_CHANNELS.onMenuCommand, wrapped);
    };
  },

  onOpenFolder(listener: (folder: string) => void) {
    const wrapped = (_event: IpcRendererEvent, payload: unknown): void => {
      if (typeof payload === "string" && payload.length > 0) listener(payload);
    };

    ipcRenderer.on(SHELL_CHANNELS.onOpenFolder, wrapped);

    return () => {
      ipcRenderer.removeListener(SHELL_CHANNELS.onOpenFolder, wrapped);
    };
  },

  async getAppInfo() {
    const parsed = parseShellAppInfo(await invokeUnknown(SHELL_CHANNELS.getAppInfo));

    return (
      parsed ?? {
        name: "Nyte",
        version: "0.0.0",
        os: process.platform,
        arch: process.arch,
        electron: process.versions.electron,
        chrome: process.versions.chrome,
      }
    );
  },

  async checkForUpdates() {
    const parsed = parseShellUpdateStatus(await invokeUnknown(SHELL_CHANNELS.checkForUpdates));

    return parsed ?? { status: "unavailable" };
  },

  async getLaunchAgentStatus() {
    const parsed = parseShellLaunchAgentStatus(
      await invokeUnknown(SHELL_CHANNELS.getLaunchAgentStatus),
    );

    return parsed ?? { installed: false, path: "" };
  },

  async listFonts() {
    const parsed = parseShellFontCatalog(await invokeUnknown(SHELL_CHANNELS.listFonts));

    return parsed ?? { sans: [], monospace: [] };
  },
};

contextBridge.exposeInMainWorld("nyteShell", bridge);
