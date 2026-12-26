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
  CodeFile,
  CodeMenuCommand,
  CodeTab,
} from "../shared/code-contract.ts";
import { cascadeBounds, insideRect, tearOffBounds } from "./code-window-layout.ts";
import type { Point, Rect } from "./code-window-layout.ts";
import { pathInside } from "./open-with.ts";
import { ignoreUntrusted, refuseUntrusted } from "./trusted-sender.ts";

export interface CodeWindowStart {
  readonly title: string;
  readonly query: Readonly<Record<string, string>>;
  readonly bounds?: Rect;
  /** The server the folder is on, by its windows' origin; this machine's when left out. */
  readonly origin?: string;
}

export interface CodeWindowsPorts {
  readonly create: (start: CodeWindowStart) => BrowserWindow;
  readonly openNyte: (chat?: string, from?: BrowserWindow) => void;
  /** The origin of the server a window shows, and this machine's without one. */
  readonly findOrigin?: (window?: BrowserWindow) => string | undefined;
  readonly onFolder?: (folder: string) => void;
}

export interface CodeWindows {
  open(folder: string, from?: BrowserWindow, file?: CodeFile): void;
  openFile(file: string): void;
  ready(window: BrowserWindow): void;
  lost(window: BrowserWindow): void;
  has(window: BrowserWindow): boolean;
  command(command: CodeMenuCommand): void;
  newWindow(): void;
}

interface Entry {
  readonly window: BrowserWindow;
  readonly origin: string | undefined;
  folder: string;
  ready: boolean;
  readonly waiting: CodeFile[];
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

  const bringForward = (window: BrowserWindow): void => {
    if (window.isVisible() || window.isMinimized()) reveal(window);
  };

  const here = ports.findOrigin?.();

  const create = (
    folder: string,
    options: { tab?: CodeTab; sidebar?: boolean; bounds?: Rect },
    origin = here,
  ) => {
    const window = ports.create({
      title: codeWindowTitle(folder),
      query: {
        folder,
        ...(options.tab === undefined ? {} : { tab: JSON.stringify(options.tab) }),
        ...(options.sidebar === false ? { sidebar: "0" } : {}),
      },
      ...(options.bounds === undefined ? {} : { bounds: options.bounds }),
      ...(origin === here || origin === undefined ? {} : { origin }),
    });
    const id = window.webContents.id;
    const entry: Entry = {
      window,
      origin,
      folder,
      ready: false,
      waiting: [],
      closing: false,
    };

    entries.set(id, entry);
    if (origin === here) ports.onFolder?.(folder);
    window.on("focus", () => {
      entries.delete(id);
      entries.set(id, entry);
      if (origin === here) ports.onFolder?.(entry.folder);
    });
    // WARNING: Electron emits `close` before the page's `beforeunload` asks for `closing`. A reload emits no `close`.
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
      if (entry.origin !== entries.get(senderId)?.origin) continue;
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

  const open = (folder: string, from?: BrowserWindow, asked?: CodeFile): void => {
    const path = asked === undefined ? undefined : pathInside(folder, asked.path);
    const file = path === undefined ? undefined : { path, line: asked?.line };
    const origin = from === undefined ? here : ports.findOrigin?.(from);
    const shown = [...entries.values()].findLast(
      (entry) => entry.folder === folder && entry.origin === origin,
    );

    if (shown !== undefined) {
      bringForward(shown.window);
      if (file !== undefined) showFile(shown, file);

      return;
    }

    create(
      folder,
      {
        tab: file === undefined ? undefined : { kind: "file", ...file },
        bounds: from === undefined || from.isFullScreen() ? undefined : from.getBounds(),
      },
      origin,
    );
  };

  const showFile = (entry: Entry, file: CodeFile): void => {
    if (entry.ready) entry.window.webContents.send(CODE_CHANNELS.openFile, file.path, file.line);
    else entry.waiting.push(file);
  };

  const openFile = (file: string): void => {
    const shown = [...entries.values()].findLast(
      (entry) =>
        !entry.window.isDestroyed() &&
        entry.origin === here &&
        pathInside(entry.folder, file) !== undefined,
    );
    const path = shown === undefined ? undefined : pathInside(shown.folder, file);

    if (shown !== undefined && path !== undefined) {
      bringForward(shown.window);
      showFile(shown, { path });

      return;
    }

    create(dirname(file), { tab: { kind: "file", path: basename(file) } });
  };

  const ready = (window: BrowserWindow): void => {
    const entry = entries.get(window.webContents.id);

    if (entry === undefined || entry.ready) return;
    entry.ready = true;
    for (const file of entry.waiting.splice(0)) showFile(entry, file);
  };

  const newWindow = (source = front()): void => {
    if (source === undefined) return;
    const bounds = source.window.getBounds();

    create(
      source.folder,
      { bounds: cascadeBounds(bounds, screen.getDisplayMatching(bounds).workArea) },
      source.origin,
    );
  };

  ipcMain.on(
    CODE_CHANNELS.open,
    ignoreUntrusted((event, folder: string, file?: CodeFile) =>
      open(folder, BrowserWindow.fromWebContents(event.sender) ?? undefined, file),
    ),
  );
  ipcMain.on(
    CODE_CHANNELS.openNyte,
    ignoreUntrusted((event, chat?: string) =>
      ports.openNyte(chat, BrowserWindow.fromWebContents(event.sender) ?? undefined),
    ),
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
    // WARNING: the page blocks on this answer, so every sender gets one.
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
    refuseUntrusted(async (event, asked: unknown): Promise<string | null> => {
      const entry = entries.get(event.sender.id);

      if (entry === undefined) return null;
      const chosen =
        typeof asked === "string" && asked.startsWith("/")
          ? asked
          : (
              await dialog.showOpenDialog(entry.window, {
                properties: ["openDirectory", "createDirectory"],
                defaultPath: entry.folder,
              })
            ).filePaths[0];

      if (chosen === undefined) return null;
      entry.folder = chosen;
      entry.waiting.length = 0;
      entry.window.setTitle(codeWindowTitle(chosen));
      if (entry.origin === here) ports.onFolder?.(chosen);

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
        create(transfer.folder, { tab: transfer.tab, sidebar: false, bounds }, sender.origin);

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
