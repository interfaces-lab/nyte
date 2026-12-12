import { execFile } from "node:child_process";
import { connect } from "node:net";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  MessageChannelMain,
  screen,
  shell,
} from "electron";
import type {
  Event,
  MenuItemConstructorOptions,
  WebContentsDidStartNavigationEventParams,
} from "electron";
import WebSocket from "ws";
import { deviceSettings, deviceSettingsPath } from "../main/device-settings.ts";
import { safeExternalUrl } from "../main/native/external-url.ts";
import { localFonts } from "../main/native/fonts.ts";
import { macOSWindowChrome, windowBackgroundColor } from "../main/window-chrome.ts";
import { servePort } from "../shared/host-port.ts";
import type { DialSocket } from "../shared/host-port.ts";
import { COMMAND_CHANNEL, WINDOW_CHANNEL } from "./commands-channel.ts";
import type {
  AcceptTabEvent,
  CommitDropPayload,
  CommitDropResult,
  DragHoverEvent,
  DragMovePayload,
  MenuCommand,
  TabPayload,
} from "./commands-channel.ts";
import { PORT_CHANNEL } from "./port-channel.ts";
import { SETTINGS_CHANNEL } from "./settings-channel.ts";
import { cascadeBounds, insideRect, tearOffBounds } from "./window-layout.ts";
import type { Point, Rect } from "./window-layout.ts";

interface CodeWindowEntry {
  readonly win: BrowserWindow;
  folder: string;
}

interface OpenWindowOptions {
  readonly folder?: string;
  readonly initialTab?: TabPayload;
  readonly sidebarOpen?: boolean;
  readonly bounds?: Rect;
}

interface ActiveDrag {
  readonly dragId: string;
  readonly senderId: number;
  hoveredId: number | null;
}

interface DropHit {
  readonly id: number;
  readonly entry: CodeWindowEntry;
  readonly localX: number;
  readonly localY: number;
}

const home = process.env["NYTE_HOME"] ?? join(homedir(), app.isPackaged ? ".nyte" : ".nyte-code");
const socketPath = join(home, "server", "nyte.sock");
const codeHtmlPath = join(import.meta.dirname, "../renderer/code.html");
const codeHtmlUrl = pathToFileURL(codeHtmlPath);

const defaultFolder = resolve(
  process.argv.find((argument) => argument.startsWith("--folder="))?.slice("--folder=".length) ??
    process.env["INIT_CWD"] ??
    process.cwd(),
);

let lastFolder = defaultFolder;
const windows = new Map<number, CodeWindowEntry>();
let activeDrag: ActiveDrag | null = null;
let stopWatchingDevice: (() => void) | undefined;

const unixSocket: DialSocket = (path) => {
  const socket = new WebSocket(`ws://localhost${path}`, {
    createConnection: () => connect(socketPath),
  });

  socket.on("error", () => undefined);

  return socket;
};

function broadcast(channel: string, ...args: unknown[]): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) {
      window.webContents.send(channel, ...args);
    }
  }
}

function openExternalUrl(url: string): void {
  void Promise.try(() => shell.openExternal(safeExternalUrl(url))).catch(() => undefined);
}

function sendCommand(command: MenuCommand): void {
  const target =
    BrowserWindow.getFocusedWindow() ??
    [...windows.values()].at(-1)?.win ??
    BrowserWindow.getAllWindows()[0];

  if (target !== undefined && !target.isDestroyed()) {
    target.webContents.send(COMMAND_CHANNEL.command, command);
  }
}

function sendDragHover(windowId: number, event: DragHoverEvent | null): void {
  const entry = windows.get(windowId);

  if (entry === undefined || entry.win.isDestroyed()) return;
  entry.win.webContents.send(WINDOW_CHANNEL.dragHover, event);
}

function clearActiveDrag(): void {
  const hoveredId = activeDrag?.hoveredId ?? null;

  activeDrag = null;
  if (hoveredId !== null) sendDragHover(hoveredId, null);
}

function openCascadedWindow(sourceId?: number): void {
  const source =
    sourceId === undefined
      ? windows.get(BrowserWindow.getFocusedWindow()?.webContents.id ?? -1)
      : windows.get(sourceId);

  if (source !== undefined && !source.win.isDestroyed()) {
    const sourceBounds = source.win.getBounds();
    const workArea = screen.getDisplayMatching(sourceBounds).workArea;

    openWindow({ folder: source.folder, bounds: cascadeBounds(sourceBounds, workArea) });

    return;
  }

  openWindow({ folder: lastFolder });
}

function findDropTarget(senderId: number, folder: string, point: Point): DropHit | undefined {
  for (const [id, entry] of [...windows.entries()].toReversed()) {
    if (id === senderId) continue;
    if (entry.win.isDestroyed() || entry.win.isMinimized() || !entry.win.isVisible()) continue;
    if (entry.folder !== folder) continue;
    const contentBounds = entry.win.getContentBounds();

    if (!insideRect(point, contentBounds)) continue;
    const zoom = entry.win.webContents.getZoomFactor();
    const scale = zoom > 0 ? zoom : 1;

    return {
      id,
      entry,
      localX: (point.x - contentBounds.x) / scale,
      localY: (point.y - contentBounds.y) / scale,
    };
  }

  return undefined;
}

function buildApplicationMenu(): Menu {
  const isMac = process.platform === "darwin";

  const appMenu: MenuItemConstructorOptions = {
    label: "Nyte Code",
    submenu: [
      { role: "about" },
      { type: "separator" },
      {
        label: "Settings…",
        accelerator: "CommandOrControl+,",
        click: () => sendCommand("settings"),
      },
      { type: "separator" },
      { role: "services" },
      { type: "separator" },
      { role: "hide" },
      { role: "hideOthers" },
      { role: "unhide" },
      { type: "separator" },
      { role: "quit" },
    ],
  };

  const fileMenu: MenuItemConstructorOptions = {
    label: "File",
    submenu: [
      {
        label: "New File…",
        accelerator: "CommandOrControl+N",
        click: () => sendCommand("new-file"),
      },
      {
        label: "New Window",
        accelerator: "CommandOrControl+Shift+N",
        click: () => openCascadedWindow(),
      },
      { type: "separator" },
      {
        label: "Open Folder…",
        accelerator: "CommandOrControl+O",
        click: () => sendCommand("open-folder"),
      },
      {
        label: "Open File…",
        click: () => sendCommand("quick-open"),
      },
      { type: "separator" },
      {
        label: "Save",
        accelerator: "CommandOrControl+S",
        click: () => sendCommand("save"),
      },
      { type: "separator" },
      {
        label: "Close Tab",
        accelerator: "CommandOrControl+W",
        click: () => sendCommand("close-tab"),
      },
      ...(isMac
        ? ([
            { role: "close", label: "Close Window", accelerator: "CommandOrControl+Shift+W" },
          ] as const)
        : ([
            { type: "separator" },
            {
              label: "Settings…",
              accelerator: "CommandOrControl+,",
              click: () => sendCommand("settings"),
            },
            { role: "quit" },
          ] as const)),
    ],
  };

  const editMenu: MenuItemConstructorOptions = {
    label: "Edit",
    submenu: [
      { role: "undo" },
      { role: "redo" },
      { type: "separator" },
      { role: "cut" },
      { role: "copy" },
      { role: "paste" },
      { role: "selectAll" },
      { type: "separator" },
      {
        label: "Find…",
        accelerator: "CommandOrControl+F",
        click: () => sendCommand("find"),
      },
      {
        label: "Find and Replace…",
        accelerator: "CommandOrControl+Alt+F",
        click: () => sendCommand("find-replace"),
      },
      {
        label: "Format Document",
        accelerator: "Shift+Alt+F",
        click: () => sendCommand("format-document"),
      },
    ],
  };

  const viewMenu: MenuItemConstructorOptions = {
    label: "View",
    submenu: [
      {
        label: "Command Palette…",
        accelerator: "CommandOrControl+Shift+P",
        click: () => sendCommand("command-menu"),
      },
      { type: "separator" },
      {
        label: "Toggle Sidebar",
        accelerator: "CommandOrControl+B",
        click: () => sendCommand("toggle-sidebar"),
      },
      {
        label: "Files",
        click: () => sendCommand("view-files"),
      },
      {
        label: "Search",
        accelerator: "CommandOrControl+Shift+F",
        click: () => sendCommand("view-search"),
      },
      {
        label: "Changes",
        click: () => sendCommand("view-changes"),
      },
      {
        label: "Outline",
        click: () => sendCommand("view-outline"),
      },
      { type: "separator" },
      {
        label: "Problems",
        accelerator: "CommandOrControl+Shift+M",
        click: () => sendCommand("toggle-problems"),
      },
      {
        label: "Terminal",
        accelerator: "Control+`",
        click: () => sendCommand("toggle-terminal"),
      },
      { type: "separator" },
      {
        label: "Split Right",
        accelerator: "CommandOrControl+\\",
        click: () => sendCommand("split-right"),
      },
      {
        label: "Split Down",
        click: () => sendCommand("split-down"),
      },
      {
        label: "Zoom Pane",
        click: () => sendCommand("toggle-zoom"),
      },
      {
        label: "Close Pane",
        click: () => sendCommand("close-pane"),
      },
      { type: "separator" },
      { role: "reload" },
      { role: "forceReload" },
      { role: "toggleDevTools" },
      { type: "separator" },
      { role: "resetZoom" },
      { role: "zoomIn" },
      { role: "zoomOut" },
      { type: "separator" },
      { role: "togglefullscreen" },
    ],
  };

  const goMenu: MenuItemConstructorOptions = {
    label: "Go",
    submenu: [
      {
        label: "Go to File…",
        accelerator: "CommandOrControl+P",
        click: () => sendCommand("quick-open"),
      },
      {
        label: "Go to Symbol…",
        accelerator: "CommandOrControl+Shift+O",
        click: () => sendCommand("go-to-symbol"),
      },
      {
        label: "Go to Line…",
        accelerator: "Control+G",
        click: () => sendCommand("go-to-line"),
      },
      { type: "separator" },
      {
        label: "Go to Definition",
        accelerator: "F12",
        click: () => sendCommand("go-to-definition"),
      },
      {
        label: "Find All References",
        accelerator: "Shift+F12",
        click: () => sendCommand("find-references"),
      },
    ],
  };

  return Menu.buildFromTemplate([
    ...(isMac ? [appMenu] : []),
    fileMenu,
    editMenu,
    viewMenu,
    goMenu,
    { role: "windowMenu" },
  ]);
}

function openWindow(options: OpenWindowOptions = {}): BrowserWindow {
  const targetFolder = options.folder ?? lastFolder;

  lastFolder = targetFolder;
  const window = new BrowserWindow({
    ...(options.bounds ?? { width: 1280, height: 820 }),
    minWidth: 720,
    minHeight: 520,
    title: `Nyte Code — ${basename(targetFolder)}`,
    backgroundColor: windowBackgroundColor(),
    ...(process.platform === "darwin" ? macOSWindowChrome() : {}),
    webPreferences: {
      preload: join(import.meta.dirname, "../preload/code.js"),
      sandbox: true,
      contextIsolation: true,
    },
  });

  const id = window.webContents.id;

  windows.set(id, { win: window, folder: targetFolder });

  window.on("focus", () => {
    const entry = windows.get(id);

    if (entry === undefined) return;
    windows.delete(id);
    windows.set(id, entry);
    lastFolder = entry.folder;
  });

  window.on("closed", () => {
    windows.delete(id);
    if (activeDrag !== null && (activeDrag.senderId === id || activeDrag.hoveredId === id)) {
      clearActiveDrag();
    }
  });

  window.webContents.setWindowOpenHandler(({ url }) => {
    openExternalUrl(url);

    return { action: "deny" };
  });

  window.webContents.on("will-navigate", (event, url) => {
    if (url === window.webContents.getURL()) return;
    const devUrl = process.env["ELECTRON_RENDERER_URL"];
    let allowed = false;

    try {
      const parsed = new URL(url);

      allowed =
        devUrl !== undefined
          ? parsed.origin === new URL(devUrl).origin
          : parsed.protocol === "file:" && parsed.pathname === codeHtmlUrl.pathname;
    } catch {
      allowed = false;
    }

    if (allowed) return;
    event.preventDefault();
    openExternalUrl(url);
  });

  const query: Record<string, string> = { folder: targetFolder, home };

  if (options.initialTab !== undefined) {
    query["tab"] = JSON.stringify(options.initialTab);
  }
  if (options.sidebarOpen === false) {
    query["sidebar"] = "0";
  }

  if (process.env["ELECTRON_RENDERER_URL"] === undefined) {
    void window.loadFile(codeHtmlPath, { query });
  } else {
    void window.loadURL(
      `${process.env["ELECTRON_RENDERER_URL"]}/code.html?${new URLSearchParams(query)}`,
    );
  }

  return window;
}

const device = deviceSettings(deviceSettingsPath(app.getPath("appData")));

ipcMain.handle(SETTINGS_CHANNEL.read, () => device.read());
ipcMain.handle(SETTINGS_CHANNEL.write, (_event, key: unknown, value: unknown) => {
  if (typeof key !== "string") throw new TypeError("A device setting is named by a string");

  return device.write(key, value);
});
ipcMain.handle(SETTINGS_CHANNEL.fonts, () => localFonts());

ipcMain.handle(COMMAND_CHANNEL.openFolder, async (event) => {
  const owner = BrowserWindow.fromWebContents(event.sender);
  const picked =
    owner === null
      ? await dialog.showOpenDialog({ properties: ["openDirectory"] })
      : await dialog.showOpenDialog(owner, { properties: ["openDirectory"] });

  if (picked.canceled) return null;
  const chosen = picked.filePaths[0];

  if (chosen === undefined) return null;
  owner?.setTitle(`Nyte Code — ${basename(chosen)}`);
  const entry = windows.get(event.sender.id);

  if (entry !== undefined) entry.folder = chosen;
  lastFolder = chosen;

  return chosen;
});

ipcMain.on(COMMAND_CHANNEL.setTitle, (event, title: unknown) => {
  if (typeof title !== "string") return;
  BrowserWindow.fromWebContents(event.sender)?.setTitle(title);
});

ipcMain.on(WINDOW_CHANNEL.setFolder, (event, nextFolder: unknown) => {
  if (typeof nextFolder !== "string" || nextFolder.length === 0) return;
  const entry = windows.get(event.sender.id);

  if (entry !== undefined) entry.folder = nextFolder;
  lastFolder = nextFolder;
});

ipcMain.on(WINDOW_CHANNEL.newWindow, (event) => {
  openCascadedWindow(event.sender.id);
});

ipcMain.on(WINDOW_CHANNEL.closeWindow, (event) => {
  const target = BrowserWindow.fromWebContents(event.sender);

  if (target !== null && !target.isDestroyed()) {
    target.close();
  }
});

ipcMain.on(WINDOW_CHANNEL.dragMove, (event, payload: DragMovePayload) => {
  const senderId = event.sender.id;
  const point = screen.getCursorScreenPoint();
  const hit = findDropTarget(senderId, payload.folder, point);
  const previousHoveredId = activeDrag?.hoveredId ?? null;

  if (previousHoveredId !== null && previousHoveredId !== (hit?.id ?? null)) {
    sendDragHover(previousHoveredId, null);
  }

  activeDrag = { dragId: payload.dragId, senderId, hoveredId: hit?.id ?? null };
  if (hit !== undefined) {
    sendDragHover(hit.id, {
      dragId: payload.dragId,
      localX: hit.localX,
      localY: hit.localY,
      label: payload.label,
    });
  }
});

ipcMain.on(WINDOW_CHANNEL.dragCancel, (event, dragId: string) => {
  if (activeDrag === null) return;
  if (activeDrag.dragId !== dragId && activeDrag.senderId !== event.sender.id) return;
  clearActiveDrag();
});

ipcMain.handle(WINDOW_CHANNEL.commitDrop, (event, payload: CommitDropPayload): CommitDropResult => {
  clearActiveDrag();
  const senderId = event.sender.id;
  const senderWin = windows.get(senderId)?.win ?? BrowserWindow.fromWebContents(event.sender);

  if (senderWin === null || senderWin.isDestroyed()) return { outcome: "cancelled" };

  const point = screen.getCursorScreenPoint();
  const hit = findDropTarget(senderId, payload.transfer.folder, point);

  if (hit !== undefined) {
    const acceptEvent: AcceptTabEvent = {
      localX: hit.localX,
      localY: hit.localY,
      transfer: payload.transfer,
    };

    hit.entry.win.webContents.send(WINDOW_CHANNEL.acceptTab, acceptEvent);
    if (hit.entry.win.isMinimized()) hit.entry.win.restore();
    hit.entry.win.show();
    hit.entry.win.focus();

    return {
      outcome: "merged",
      shouldCloseSource: payload.onlyTab && windows.size > 1,
    };
  }

  const workArea = screen.getDisplayNearestPoint(point).workArea;
  const bounds = tearOffBounds(point, payload.grabOffset, senderWin.getBounds(), workArea);

  if (payload.onlyTab) {
    if (!senderWin.isMaximized() && !senderWin.isFullScreen()) {
      senderWin.setBounds(bounds);
    }

    return { outcome: "repositioned" };
  }

  openWindow({
    folder: payload.transfer.folder,
    initialTab: payload.transfer.tab,
    sidebarOpen: false,
    bounds,
  });

  return { outcome: "torn-off" };
});

ipcMain.on(PORT_CHANNEL, (event) => {
  const sender = event.sender;

  if (sender.isDestroyed()) return;
  const { port1, port2 } = new MessageChannelMain();
  let tornDown = false;
  let onClosed: (() => void) | undefined;

  const onNavigate = (details: Event<WebContentsDidStartNavigationEventParams>): void => {
    if (details.isMainFrame && !details.isSameDocument) teardown();
  };

  const teardown = (): void => {
    if (tornDown) return;
    tornDown = true;
    if (!sender.isDestroyed()) {
      sender.off("destroyed", teardown);
      sender.off("did-start-navigation", onNavigate);
    }
    port1.close();
    onClosed?.();
  };

  servePort(
    {
      open({ message, closed }) {
        onClosed = closed;
        port1.on("message", (sent) => message(sent.data));
        port1.once("close", teardown);
        sender.once("destroyed", teardown);
        sender.on("did-start-navigation", onNavigate);
        port1.start();
      },
      post: (message) => {
        if (!tornDown) port1.postMessage(message);
      },
      close: teardown,
    },
    unixSocket,
  );
  sender.postMessage(PORT_CHANNEL, null, [port2]);
});

void app.whenReady().then(() => {
  Menu.setApplicationMenu(buildApplicationMenu());
  const nyte =
    process.env["NYTE_EXECUTABLE"] ??
    (app.isPackaged ? "nyte" : resolve(import.meta.dirname, "../../../../server/nyte"));

  const serverAction =
    !app.isPackaged && process.env["NYTE_HOME"] === undefined ? "restart" : "start";

  execFile(nyte, ["server", serverAction, "--home", home], (error, _stdout, stderr) => {
    if (error === null) {
      broadcast(COMMAND_CHANNEL.serverReady);

      return;
    }
    dialog.showErrorBox(
      "Nyte Code couldn't start the Nyte server",
      `${nyte} server ${serverAction} --home ${home}\n\n${stderr.trim() || error.message}`,
    );
  });
  stopWatchingDevice = device.watch((record) => {
    broadcast(SETTINGS_CHANNEL.changed, record);
  });
  openWindow({ folder: defaultFolder });
});

app.on("will-quit", () => {
  stopWatchingDevice?.();
  stopWatchingDevice = undefined;
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("activate", () => {
  void app.whenReady().then(() => {
    if (windows.size === 0) openWindow({ folder: lastFolder });
  });
});
