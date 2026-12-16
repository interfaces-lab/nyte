import { BrowserWindow, dialog, ipcMain, nativeTheme, Notification, shell } from "electron";
import type { IpcMainEvent } from "electron";
import { SHELL_CHANNELS } from "../shared/bridge-contract.ts";
import type { ShellAppInfo, ShellUpdateStatus } from "../shared/bridge-contract.ts";
import { localFonts } from "./native/fonts.ts";

export interface OsVerbsOptions {
  readonly createWindow: (parent?: BrowserWindow, url?: string) => BrowserWindow;
  readonly checkForUpdates: () => Promise<ShellUpdateStatus>;
  readonly getAppInfo: () => ShellAppInfo;
  readonly onWindowReady: (window: BrowserWindow) => void;
  readonly onZoomUpdated: (window: BrowserWindow, factor: number) => void;
}

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 3;

const KEPT_NOTIFICATIONS = 100;

const keptNotifications = new Set<Notification>();

const NOTIFICATION_REPEAT_MS = 5000;

const recentNotifications = new Map<string, number>();

export function safeExternalUrl(input: string): string {
  const parsed = new URL(input);

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("Only http and https URLs can be opened");
  }

  return parsed.toString();
}

function clampZoom(value: number): number {
  if (!Number.isFinite(value)) return 1;

  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value));
}

export function registerOsVerbs(options: OsVerbsOptions): () => void {
  const handledChannels: string[] = [];
  const listenedChannels: [string, (event: IpcMainEvent, ...args: unknown[]) => void][] = [];

  const handle = (channel: string, listener: Parameters<typeof ipcMain.handle>[1]): void => {
    handledChannels.push(channel);
    ipcMain.handle(channel, listener);
  };

  const listen = (
    channel: string,
    listener: (event: IpcMainEvent, ...args: unknown[]) => void,
  ): void => {
    listenedChannels.push([channel, listener]);
    ipcMain.on(channel, listener);
  };

  handle(SHELL_CHANNELS.pickFolder, async (event, rawDefaultPath: unknown) => {
    const owner = BrowserWindow.fromWebContents(event.sender);
    const defaultPath =
      typeof rawDefaultPath === "string" && rawDefaultPath.length > 0 ? rawDefaultPath : undefined;
    const properties: "openDirectory"[] = ["openDirectory"];
    const dialogOptions = {
      properties,
      ...(defaultPath === undefined ? {} : { defaultPath }),
    };
    const result =
      owner === null
        ? await dialog.showOpenDialog(dialogOptions)
        : await dialog.showOpenDialog(owner, dialogOptions);

    if (result.canceled) return null;

    return result.filePaths[0] ?? null;
  });

  handle(SHELL_CHANNELS.openExternal, async (_event, url: unknown) => {
    if (typeof url !== "string") throw new TypeError("URL must be a string");
    await shell.openExternal(safeExternalUrl(url));
  });

  handle(SHELL_CHANNELS.revealInFolder, (_event, targetPath: unknown) => {
    if (typeof targetPath !== "string" || targetPath.length === 0) {
      throw new TypeError("Path must be a non-empty string");
    }
    shell.showItemInFolder(targetPath);
  });

  handle(SHELL_CHANNELS.setTheme, (_event, theme: unknown) => {
    if (theme !== "system" && theme !== "light" && theme !== "dark") {
      throw new TypeError("Theme must be system, light, or dark");
    }
    nativeTheme.themeSource = theme;
  });

  handle(SHELL_CHANNELS.newWindow, (event, rawUrl: unknown) => {
    const owner = BrowserWindow.fromWebContents(event.sender);
    const url = typeof rawUrl === "string" && rawUrl.length > 0 ? rawUrl : undefined;

    options.createWindow(owner ?? undefined, url);
  });

  listen(SHELL_CHANNELS.setWindowTitle, (event, title: unknown) => {
    if (typeof title !== "string") return;
    const owner = BrowserWindow.fromWebContents(event.sender);

    if (owner !== null && !owner.isDestroyed()) owner.setTitle(title);
  });

  listen(SHELL_CHANNELS.windowReady, (event) => {
    const owner = BrowserWindow.fromWebContents(event.sender);

    if (owner !== null && !owner.isDestroyed()) options.onWindowReady(owner);
  });

  handle(SHELL_CHANNELS.getZoom, (event) => event.sender.getZoomFactor());

  handle(SHELL_CHANNELS.setZoom, (event, rawFactor: unknown) => {
    const factor = typeof rawFactor === "number" ? clampZoom(rawFactor) : 1;

    event.sender.setZoomFactor(factor);
    const owner = BrowserWindow.fromWebContents(event.sender);

    if (owner !== null && !owner.isDestroyed()) options.onZoomUpdated(owner, factor);
  });

  handle(SHELL_CHANNELS.resetZoom, (event) => {
    event.sender.setZoomFactor(1);
    const owner = BrowserWindow.fromWebContents(event.sender);

    if (owner !== null && !owner.isDestroyed()) options.onZoomUpdated(owner, 1);
  });

  handle(SHELL_CHANNELS.notify, (event, rawInput: unknown) => {
    if (typeof rawInput !== "object" || rawInput === null) return;
    if (!("title" in rawInput) || typeof rawInput.title !== "string") return;
    if (!Notification.isSupported() || BrowserWindow.getFocusedWindow() !== null) return;

    const body =
      "body" in rawInput && typeof rawInput.body === "string" ? rawInput.body : undefined;
    const chatId =
      "chatId" in rawInput && typeof rawInput.chatId === "string" ? rawInput.chatId : undefined;
    const silent = "silent" in rawInput && rawInput.silent === true;
    const said = JSON.stringify([rawInput.title, body, chatId]);
    const now = Date.now();

    for (const [key, at] of recentNotifications) {
      if (now - at > NOTIFICATION_REPEAT_MS) recentNotifications.delete(key);
    }

    if (recentNotifications.has(said)) return;
    recentNotifications.set(said, now);

    const owner = BrowserWindow.fromWebContents(event.sender);
    const notification = new Notification({
      title: rawInput.title,
      ...(body === undefined ? {} : { body }),
      silent,
    });
    const forget = (): void => void keptNotifications.delete(notification);

    notification.on("click", () => {
      forget();
      if (owner === null || owner.isDestroyed()) return;
      if (owner.isMinimized()) owner.restore();
      owner.show();
      owner.focus();
      if (chatId !== undefined) owner.webContents.send(SHELL_CHANNELS.onNotificationClick, chatId);
    });
    notification.on("close", forget);
    keptNotifications.add(notification);

    for (const old of keptNotifications) {
      if (keptNotifications.size <= KEPT_NOTIFICATIONS) break;
      keptNotifications.delete(old);
    }

    notification.show();
  });

  handle(SHELL_CHANNELS.getAppInfo, () => options.getAppInfo());

  handle(SHELL_CHANNELS.checkForUpdates, () => options.checkForUpdates());

  handle(SHELL_CHANNELS.listFonts, () => localFonts());

  return () => {
    for (const channel of handledChannels) {
      ipcMain.removeHandler(channel);
    }
    for (const [channel, listener] of listenedChannels) {
      ipcMain.removeListener(channel, listener);
    }
  };
}
