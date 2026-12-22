import {
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  nativeTheme,
  Notification,
  shell,
} from "electron";
import type { IpcMainEvent } from "electron";
import { SHELL_CHANNELS } from "../shared/bridge-contract.ts";
import type { ShellAppInfo, ShellTheme, ShellUpdateStatus } from "../shared/bridge-contract.ts";
import { systemAccentColor, watchAccentColor } from "./accent-color.ts";
import { showNotification } from "./alerts.ts";
import { localFonts } from "./native/fonts.ts";
import { ignoreUntrusted, refuseUntrusted } from "./trusted-sender.ts";

export interface OsVerbsOptions {
  readonly createWindow: (parent?: BrowserWindow, url?: string) => BrowserWindow;
  readonly checkForUpdates: () => Promise<ShellUpdateStatus>;
  readonly getAppInfo: () => ShellAppInfo;
  readonly onWindowReady: (window: BrowserWindow) => void;
  /** A window's Editor has text that isn't on disk, or no longer does. */
  readonly onUnsaved: (window: BrowserWindow, unsaved: boolean) => void;
  /**
   * Saves the theme a window chose, so the next launch paints its first frame in it. A failed
   * save is ignored.
   */
  readonly keepTheme: (theme: ShellTheme) => Promise<void>;
  readonly onZoomUpdated: (window: BrowserWindow, factor: number) => void;
  /** Opens the Settings window, on `page` when the asking window names one. */
  readonly openSettings: (page?: string) => void;
}

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 3;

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

/**
 * Registers the IPC handlers behind the window bridge's OS calls: dialogs, links, theme, zoom,
 * notifications, fonts, accent colour and the clipboard. Messages from anywhere but an app
 * window's main frame are refused or ignored. Returns a function that removes the handlers and
 * stops watching the accent colour.
 */
export function registerOsVerbs(options: OsVerbsOptions): () => void {
  const handledChannels: string[] = [];
  const listenedChannels: [string, (event: IpcMainEvent, ...args: unknown[]) => void][] = [];

  const handle = (channel: string, listener: Parameters<typeof ipcMain.handle>[1]): void => {
    handledChannels.push(channel);
    ipcMain.handle(channel, refuseUntrusted(listener));
  };

  const listen = (
    channel: string,
    listener: (event: IpcMainEvent, ...args: unknown[]) => void,
  ): void => {
    const guarded = ignoreUntrusted(listener);

    listenedChannels.push([channel, guarded]);
    ipcMain.on(channel, guarded);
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
    void options.keepTheme(theme).catch(() => undefined);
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

  listen(SHELL_CHANNELS.setUnsaved, (event, unsaved: unknown) => {
    const owner = BrowserWindow.fromWebContents(event.sender);

    if (owner !== null && !owner.isDestroyed()) options.onUnsaved(owner, unsaved !== false);
  });

  listen(SHELL_CHANNELS.openSettings, (_event, page: unknown) => {
    options.openSettings(typeof page === "string" ? page : undefined);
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

  handle(SHELL_CHANNELS.notify, (event, input: unknown) => {
    if (typeof input !== "object" || input === null) return;
    if (!("title" in input) || typeof input.title !== "string" || "chatId" in input) return;
    if (!Notification.isSupported() || BrowserWindow.getFocusedWindow() !== null) return;

    const body = "body" in input && typeof input.body === "string" ? input.body : undefined;
    const owner = BrowserWindow.fromWebContents(event.sender);

    showNotification(
      {
        title: input.title,
        ...(body === undefined ? {} : { body }),
        silent: "silent" in input && input.silent === true,
      },
      () => {
        if (owner === null || owner.isDestroyed()) return;
        if (owner.isMinimized()) owner.restore();
        owner.show();
        owner.focus();
      },
    );
  });

  handle(SHELL_CHANNELS.getAppInfo, () => options.getAppInfo());

  handle(SHELL_CHANNELS.checkForUpdates, () => options.checkForUpdates());

  handle(SHELL_CHANNELS.listFonts, () => localFonts());

  handle(SHELL_CHANNELS.getAccentColor, () => systemAccentColor());

  const unwatchAccentColor = watchAccentColor();

  handle(SHELL_CHANNELS.writeClipboardText, async (_event, text: unknown) => {
    if (typeof text !== "string") throw new TypeError("Clipboard text must be a string");
    await clipboard.writeText(text);
  });

  return () => {
    unwatchAccentColor();
    for (const channel of handledChannels) {
      ipcMain.removeHandler(channel);
    }
    for (const [channel, listener] of listenedChannels) {
      ipcMain.removeListener(channel, listener);
    }
  };
}
