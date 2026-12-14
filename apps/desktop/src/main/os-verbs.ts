import {
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  nativeTheme,
  Notification,
  shell,
} from "electron";
import type { IpcMainEvent, MenuItemConstructorOptions } from "electron";
import { parseShellTheme, SHELL_CHANNELS } from "../shared/bridge-contract.ts";
import type {
  ShellAppInfo,
  ShellContextMenuItem,
  ShellResolvedTheme,
  ShellThemeState,
  ShellUpdateStatus,
} from "../shared/bridge-contract.ts";
import { getLaunchAgentStatus } from "./launchd.ts";
import { localFonts } from "./native/fonts.ts";

export interface OsVerbsOptions {
  readonly createWindow: (parent?: BrowserWindow, url?: string) => BrowserWindow;
  readonly createTab: (parent?: BrowserWindow, url?: string) => BrowserWindow;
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

function resolvedTheme(): ShellResolvedTheme {
  return nativeTheme.shouldUseDarkColors ? "dark" : "light";
}

function currentThemeState(): ShellThemeState {
  return {
    preference: nativeTheme.themeSource,
    resolved: resolvedTheme(),
  };
}

function broadcastTheme(): void {
  const resolved = resolvedTheme();

  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) {
      window.webContents.send(SHELL_CHANNELS.onThemeChange, resolved);
    }
  }
}

function clampZoom(value: number): number {
  if (!Number.isFinite(value)) return 1;

  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value));
}

function parseContextMenuItems(value: unknown): ShellContextMenuItem[] {
  if (!Array.isArray(value)) return [];
  const items: ShellContextMenuItem[] = [];

  for (const entry of value) {
    if (typeof entry !== "object" || entry === null) continue;
    const id = "id" in entry && typeof entry.id === "string" ? entry.id : "";
    const label = "label" in entry && typeof entry.label === "string" ? entry.label : "";
    const enabled =
      "enabled" in entry && typeof entry.enabled === "boolean" ? entry.enabled : undefined;
    const role = "role" in entry && entry.role === "separator" ? "separator" : undefined;

    if (role === undefined && id === "") continue;
    items.push({
      id,
      label,
      ...(enabled === undefined ? {} : { enabled }),
      ...(role === undefined ? {} : { role }),
    });
  }

  return items;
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

  handle(SHELL_CHANNELS.pickFiles, async (event, rawOptions: unknown) => {
    const multiple =
      typeof rawOptions === "object" &&
      rawOptions !== null &&
      "multiple" in rawOptions &&
      rawOptions.multiple === true;
    const properties: ("openFile" | "multiSelections")[] = multiple
      ? ["openFile", "multiSelections"]
      : ["openFile"];
    const owner = BrowserWindow.fromWebContents(event.sender);
    const result =
      owner === null
        ? await dialog.showOpenDialog({ properties })
        : await dialog.showOpenDialog(owner, { properties });

    if (result.canceled) return [];

    return result.filePaths;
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

  handle(SHELL_CHANNELS.openPath, async (_event, targetPath: unknown) => {
    if (typeof targetPath !== "string" || targetPath.length === 0) {
      throw new TypeError("Path must be a non-empty string");
    }
    const error = await shell.openPath(targetPath);

    if (error !== "") throw new Error(error);
  });

  handle(
    SHELL_CHANNELS.showContextMenu,
    (event, rawItems: unknown, rawX: unknown, rawY: unknown) => {
      const owner = BrowserWindow.fromWebContents(event.sender);
      const items = parseContextMenuItems(rawItems);

      if (items.length === 0) return null;

      const x = typeof rawX === "number" && Number.isFinite(rawX) ? Math.round(rawX) : undefined;
      const y = typeof rawY === "number" && Number.isFinite(rawY) ? Math.round(rawY) : undefined;

      return new Promise<string | null>((resolve) => {
        let picked: string | null = null;

        const template: MenuItemConstructorOptions[] = items.map((item) =>
          item.role === "separator"
            ? { type: "separator" }
            : {
                label: item.label,
                enabled: item.enabled ?? true,
                click: () => {
                  picked = item.id;
                },
              },
        );

        Menu.buildFromTemplate(template).popup({
          ...(owner === null || owner.isDestroyed() ? {} : { window: owner }),
          ...(x === undefined || y === undefined ? {} : { x, y }),
          callback: () => resolve(picked),
        });
      });
    },
  );

  handle(SHELL_CHANNELS.readClipboardText, () => clipboard.readText());

  handle(SHELL_CHANNELS.writeClipboardText, async (_event, text: unknown) => {
    if (typeof text !== "string") throw new TypeError("Clipboard text must be a string");
    await clipboard.writeText(text);
  });

  handle(SHELL_CHANNELS.getTheme, () => currentThemeState());

  handle(SHELL_CHANNELS.setTheme, (_event, rawTheme: unknown) => {
    const theme = parseShellTheme(rawTheme);

    if (theme === undefined) throw new TypeError("Theme must be system, light, or dark");
    nativeTheme.themeSource = theme;
    broadcastTheme();
  });

  handle(SHELL_CHANNELS.newWindow, (event, rawUrl: unknown) => {
    const owner = BrowserWindow.fromWebContents(event.sender);
    const url = typeof rawUrl === "string" && rawUrl.length > 0 ? rawUrl : undefined;

    options.createWindow(owner ?? undefined, url);
  });

  listen(SHELL_CHANNELS.closeWindow, (event) => {
    const owner = BrowserWindow.fromWebContents(event.sender);

    if (owner !== null && !owner.isDestroyed()) owner.close();
  });

  listen(SHELL_CHANNELS.minimizeWindow, (event) => {
    const owner = BrowserWindow.fromWebContents(event.sender);

    if (owner !== null && !owner.isDestroyed()) owner.minimize();
  });

  listen(SHELL_CHANNELS.toggleMaximizeWindow, (event) => {
    const owner = BrowserWindow.fromWebContents(event.sender);

    if (owner === null || owner.isDestroyed()) return;
    if (owner.isMaximized()) {
      owner.unmaximize();

      return;
    }
    owner.maximize();
  });

  listen(SHELL_CHANNELS.focusWindow, (event) => {
    const owner = BrowserWindow.fromWebContents(event.sender);

    if (owner === null || owner.isDestroyed()) return;
    if (owner.isMinimized()) owner.restore();
    owner.show();
    owner.focus();
  });

  listen(SHELL_CHANNELS.setWindowTitle, (event, title: unknown) => {
    if (typeof title !== "string") return;
    const owner = BrowserWindow.fromWebContents(event.sender);

    if (owner !== null && !owner.isDestroyed()) owner.setTitle(title);
  });

  listen(SHELL_CHANNELS.startWindowDrag, (event) => {
    const owner = BrowserWindow.fromWebContents(event.sender);

    if (owner !== null && !owner.isDestroyed()) owner.focus();
  });

  listen(SHELL_CHANNELS.windowReady, (event) => {
    const owner = BrowserWindow.fromWebContents(event.sender);

    if (owner !== null && !owner.isDestroyed()) options.onWindowReady(owner);
  });

  handle(SHELL_CHANNELS.newTab, (event, rawUrl: unknown) => {
    const owner = BrowserWindow.fromWebContents(event.sender);
    const url = typeof rawUrl === "string" && rawUrl.length > 0 ? rawUrl : undefined;

    options.createTab(owner ?? undefined, url);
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

  handle(SHELL_CHANNELS.getLaunchAgentStatus, () => getLaunchAgentStatus());

  handle(SHELL_CHANNELS.listFonts, () => localFonts());

  nativeTheme.on("updated", broadcastTheme);

  return () => {
    nativeTheme.off("updated", broadcastTheme);
    for (const channel of handledChannels) {
      ipcMain.removeHandler(channel);
    }
    for (const [channel, listener] of listenedChannels) {
      ipcMain.removeListener(channel, listener);
    }
  };
}
