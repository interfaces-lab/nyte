import { basename, dirname } from "node:path";
import { BrowserWindow, dialog, ipcMain, screen } from "electron";
import type { IpcMainEvent } from "electron";
import { CODE_CHANNELS } from "../shared/code-contract.ts";
import type {
  CodeAcceptTab,
  CodeCommitDrop,
  CodeCommitDropResult,
  CodeDragHover,
  CodeDragMove,
  CodeMenuCommand,
  CodeTab,
} from "../shared/code-contract.ts";
import { besideBounds, cascadeBounds, insideRect, tearOffBounds } from "./code-window-layout.ts";
import type { Point, Rect } from "./code-window-layout.ts";
import { pathInside } from "./open-with.ts";
import { ignoreUntrusted, refuseUntrusted } from "./trusted-sender.ts";

/** What a new Nyte Code window starts on. */
export interface CodeWindowStart {
  readonly title: string;
  readonly query: Readonly<Record<string, string>>;
  readonly bounds?: Rect;
}

export interface CodeWindowsPorts {
  /** Makes a window on the renderer's Code page. */
  readonly create: (start: CodeWindowStart) => BrowserWindow;
  /** Shows the chat window, making one when none is open; with `chat`, on that chat. */
  readonly openNyte: (chat?: string) => void;
  /** The folder of the Code window in front, whenever a window opens, comes forward or moves. */
  readonly onFolder?: (folder: string) => void;
}

export interface CodeWindows {
  /**
   * Shows `folder` in Nyte Code: the window already on it, or a new one beside `from`. With
   * `chat`, that window docks the chat.
   */
  open(folder: string, from?: BrowserWindow, chat?: string): void;
  /**
   * Opens `file`, an absolute path, in the editor of the window last in front whose folder holds
   * it, or in a new window on the file's folder.
   */
  openFile(file: string): void;
  /** The window's page has drawn: hands it the files asked for while it loaded. */
  ready(window: BrowserWindow): void;
  /** The window's renderer is gone: files and chats asked for wait for its next page to be `ready`. */
  lost(window: BrowserWindow): void;
  has(window: BrowserWindow): boolean;
  /** Sends a menu command to the Nyte Code window in front. */
  command(command: CodeMenuCommand): void;
  /** Opens another window on the folder of the one in front. */
  newWindow(): void;
}

interface Entry {
  readonly window: BrowserWindow;
  folder: string;
  ready: boolean;
  readonly waiting: string[];
  chat: string | undefined;
  closing: boolean;
}

interface ActiveDrag {
  readonly dragId: string;
  readonly senderId: number;
  hoveredId: number | null;
}

interface DropHit {
  readonly id: number;
  readonly entry: Entry;
  readonly localX: number;
  readonly localY: number;
}

function codeWindowTitle(folder: string): string {
  return `Nyte Code — ${basename(folder)}`;
}

const BESIDE_MIN_WIDTH = 720;

export function startCodeWindows(ports: CodeWindowsPorts): CodeWindows {
  const entries = new Map<number, Entry>();
  let activeDrag: ActiveDrag | null = null;

  const front = (): Entry | undefined =>
    entries.get(BrowserWindow.getFocusedWindow()?.webContents.id ?? -1) ??
    [...entries.values()].at(-1);

  const reveal = (window: BrowserWindow): void => {
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  };

  // WARNING: a window its page hasn't shown yet would show empty; the page shows it once it has drawn.
  const bringForward = (window: BrowserWindow): void => {
    if (window.isVisible() || window.isMinimized()) reveal(window);
  };

  const create = (
    folder: string,
    options: { tab?: CodeTab; sidebar?: boolean; bounds?: Rect; chat?: string },
  ) => {
    const window = ports.create({
      title: codeWindowTitle(folder),
      query: {
        folder,
        ...(options.tab === undefined ? {} : { tab: JSON.stringify(options.tab) }),
        ...(options.sidebar === false ? { sidebar: "0" } : {}),
        ...(options.chat === undefined ? {} : { chat: options.chat }),
      },
      ...(options.bounds === undefined ? {} : { bounds: options.bounds }),
    });
    const id = window.webContents.id;
    const entry: Entry = {
      window,
      folder,
      ready: false,
      waiting: [],
      chat: undefined,
      closing: false,
    };

    entries.set(id, entry);
    ports.onFolder?.(folder);
    window.on("focus", () => {
      entries.delete(id);
      entries.set(id, entry);
      ports.onFolder?.(entry.folder);
    });
    // WARNING: Electron emits `close` before the page's `beforeunload`, which asks for `closing`; a reload emits none.
    window.on("close", () => {
      entry.closing = true;
    });
    window.on("closed", () => {
      entries.delete(id);
      if (activeDrag?.senderId === id || activeDrag?.hoveredId === id) clearDrag();
    });
  };

  const sendHover = (id: number, event: CodeDragHover | null): void => {
    entries.get(id)?.window.webContents.send(CODE_CHANNELS.dragHover, event);
  };

  const clearDrag = (): void => {
    const hoveredId = activeDrag?.hoveredId ?? null;

    activeDrag = null;
    if (hoveredId !== null) sendHover(hoveredId, null);
  };

  const dropTarget = (senderId: number, folder: string, point: Point): DropHit | undefined => {
    for (const [id, entry] of [...entries.entries()].toReversed()) {
      if (id === senderId || entry.folder !== folder) continue;
      if (entry.window.isMinimized() || !entry.window.isVisible()) continue;
      const content = entry.window.getContentBounds();

      if (!insideRect(point, content)) continue;
      const scale = entry.window.webContents.getZoomFactor();

      return {
        id,
        entry,
        localX: (point.x - content.x) / scale,
        localY: (point.y - content.y) / scale,
      };
    }

    return undefined;
  };

  const showChat = (entry: Entry, chat: string): void => {
    if (entry.ready) entry.window.webContents.send(CODE_CHANNELS.showChat, chat);
    else entry.chat = chat;
  };

  const open = (folder: string, from?: BrowserWindow, chat?: string): void => {
    const shown = [...entries.values()].findLast((entry) => entry.folder === folder);

    if (shown !== undefined) {
      bringForward(shown.window);
      if (chat !== undefined) showChat(shown, chat);

      return;
    }

    if (from === undefined || from.isFullScreen()) {
      create(folder, chat === undefined ? {} : { chat });

      return;
    }
    const bounds = from.getBounds();

    create(folder, {
      bounds: besideBounds(bounds, screen.getDisplayMatching(bounds).workArea, BESIDE_MIN_WIDTH),
      ...(chat === undefined ? {} : { chat }),
    });
  };

  const showFile = (entry: Entry, path: string): void => {
    if (entry.ready) entry.window.webContents.send(CODE_CHANNELS.openFile, path);
    else entry.waiting.push(path);
  };

  const openFile = (file: string): void => {
    const shown = [...entries.values()].findLast(
      (entry) => !entry.window.isDestroyed() && pathInside(entry.folder, file) !== undefined,
    );
    const path = shown === undefined ? undefined : pathInside(shown.folder, file);

    if (shown !== undefined && path !== undefined) {
      bringForward(shown.window);
      showFile(shown, path);

      return;
    }

    create(dirname(file), { tab: { kind: "file", path: basename(file) } });
  };

  const ready = (window: BrowserWindow): void => {
    const entry = entries.get(window.webContents.id);

    if (entry === undefined || entry.ready) return;
    entry.ready = true;
    for (const path of entry.waiting.splice(0)) showFile(entry, path);
    if (entry.chat !== undefined) showChat(entry, entry.chat);
    entry.chat = undefined;
  };

  const newWindow = (source = front()): void => {
    if (source === undefined) return;
    const bounds = source.window.getBounds();

    create(source.folder, {
      bounds: cascadeBounds(bounds, screen.getDisplayMatching(bounds).workArea),
    });
  };

  ipcMain.on(
    CODE_CHANNELS.open,
    ignoreUntrusted((event, folder: string, chat?: string) =>
      open(folder, BrowserWindow.fromWebContents(event.sender) ?? undefined, chat),
    ),
  );
  ipcMain.on(
    CODE_CHANNELS.openNyte,
    ignoreUntrusted((_event, chat?: string) => ports.openNyte(chat)),
  );
  ipcMain.on(
    CODE_CHANNELS.newWindow,
    ignoreUntrusted((event) => newWindow(entries.get(event.sender.id))),
  );
  ipcMain.on(
    CODE_CHANNELS.closeWindow,
    ignoreUntrusted((event) => entries.get(event.sender.id)?.window.close()),
  );
  ipcMain.on(CODE_CHANNELS.closing, (event: IpcMainEvent) => {
    // WARNING: the page waits on this answer, so every sender gets one; a page main doesn't know stops its terminals as before.
    event.returnValue = entries.get(event.sender.id)?.closing ?? true;
  });
  ipcMain.on(
    CODE_CHANNELS.dragMove,
    ignoreUntrusted((event, { dragId, folder, label }: CodeDragMove) => {
      const senderId = event.sender.id;
      const hit = dropTarget(senderId, folder, screen.getCursorScreenPoint());
      const before = activeDrag?.hoveredId ?? null;

      if (before !== null && before !== (hit?.id ?? null)) sendHover(before, null);
      activeDrag = { dragId, senderId, hoveredId: hit?.id ?? null };
      if (hit !== undefined) {
        sendHover(hit.id, { dragId, localX: hit.localX, localY: hit.localY, label });
      }
    }),
  );
  ipcMain.on(
    CODE_CHANNELS.dragCancel,
    ignoreUntrusted((event, dragId: string) => {
      if (activeDrag?.dragId === dragId || activeDrag?.senderId === event.sender.id) clearDrag();
    }),
  );

  ipcMain.handle(
    CODE_CHANNELS.openFolder,
    refuseUntrusted(async (event): Promise<string | null> => {
      const entry = entries.get(event.sender.id);

      if (entry === undefined) return null;
      const picked = await dialog.showOpenDialog(entry.window, {
        properties: ["openDirectory", "createDirectory"],
        defaultPath: entry.folder,
      });
      const chosen = picked.filePaths[0];

      if (chosen === undefined) return null;
      entry.folder = chosen;
      entry.waiting.length = 0;
      entry.chat = undefined;
      entry.window.setTitle(codeWindowTitle(chosen));
      ports.onFolder?.(chosen);

      return chosen;
    }),
  );
  ipcMain.handle(
    CODE_CHANNELS.commitDrop,
    refuseUntrusted(
      (event, { transfer, grabOffset, onlyTab }: CodeCommitDrop): CodeCommitDropResult => {
        clearDrag();
        const sender = entries.get(event.sender.id);

        if (sender === undefined) return { outcome: "cancelled" };
        const point = screen.getCursorScreenPoint();
        const hit = dropTarget(event.sender.id, transfer.folder, point);

        if (hit !== undefined) {
          const accept: CodeAcceptTab = { localX: hit.localX, localY: hit.localY, transfer };

          hit.entry.window.webContents.send(CODE_CHANNELS.acceptTab, accept);
          reveal(hit.entry.window);

          return { outcome: "merged", shouldCloseSource: onlyTab && entries.size > 1 };
        }
        const bounds = tearOffBounds(
          point,
          grabOffset,
          sender.window.getBounds(),
          screen.getDisplayNearestPoint(point).workArea,
        );

        if (onlyTab) {
          if (!sender.window.isMaximized() && !sender.window.isFullScreen()) {
            sender.window.setBounds(bounds);
          }

          return { outcome: "repositioned" };
        }
        create(transfer.folder, { tab: transfer.tab, sidebar: false, bounds });

        return { outcome: "torn-off" };
      },
    ),
  );

  return {
    open,
    openFile,
    ready,
    lost: (window) => {
      const entry = entries.get(window.webContents.id);

      if (entry !== undefined) entry.ready = false;
    },
    has: (window) => [...entries.values()].some((entry) => entry.window === window),
    command: (command) => front()?.window.webContents.send(CODE_CHANNELS.command, command),
    newWindow: () => newWindow(),
  };
}
