import { contextBridge, ipcRenderer } from "electron";
import { COMMAND_CHANNEL, WINDOW_CHANNEL } from "./commands-channel.ts";
import type {
  AcceptTabEvent,
  CommitDropPayload,
  CommitDropResult,
  DragHoverEvent,
  DragMovePayload,
} from "./commands-channel.ts";
import { PORT_CHANNEL } from "./port-channel.ts";
import { SETTINGS_CHANNEL } from "./settings-channel.ts";

contextBridge.exposeInMainWorld("nyteCode", {
  platform: process.platform,
  openPort: () => ipcRenderer.send(PORT_CHANNEL),
  openFolder: () => ipcRenderer.invoke(COMMAND_CHANNEL.openFolder),
  setTitle: (title: string) => ipcRenderer.send(COMMAND_CHANNEL.setTitle, title),
  onCommand: (listener: (command: string) => void) => {
    const forward = (_event: unknown, command: unknown): void => {
      if (typeof command === "string") listener(command);
    };

    ipcRenderer.on(COMMAND_CHANNEL.command, forward);

    return () => ipcRenderer.off(COMMAND_CHANNEL.command, forward);
  },
  onServerReady: (listener: () => void) => {
    const forward = (): void => listener();

    ipcRenderer.on(COMMAND_CHANNEL.serverReady, forward);

    return () => ipcRenderer.off(COMMAND_CHANNEL.serverReady, forward);
  },
  windows: {
    dragMove: (payload: DragMovePayload) => ipcRenderer.send(WINDOW_CHANNEL.dragMove, payload),
    dragCancel: (dragId: string) => ipcRenderer.send(WINDOW_CHANNEL.dragCancel, dragId),
    commitDrop: (payload: CommitDropPayload): Promise<CommitDropResult> =>
      ipcRenderer.invoke(WINDOW_CHANNEL.commitDrop, payload),
    closeWindow: () => ipcRenderer.send(WINDOW_CHANNEL.closeWindow),
    newWindow: () => ipcRenderer.send(WINDOW_CHANNEL.newWindow),
    setFolder: (folder: string) => ipcRenderer.send(WINDOW_CHANNEL.setFolder, folder),
    onDragHover: (listener: (event: DragHoverEvent | null) => void) => {
      const forward = (_event: unknown, payload: DragHoverEvent | null): void => listener(payload);

      ipcRenderer.on(WINDOW_CHANNEL.dragHover, forward);

      return () => ipcRenderer.off(WINDOW_CHANNEL.dragHover, forward);
    },
    onAcceptTab: (listener: (event: AcceptTabEvent) => void) => {
      const forward = (_event: unknown, payload: AcceptTabEvent): void => listener(payload);

      ipcRenderer.on(WINDOW_CHANNEL.acceptTab, forward);

      return () => ipcRenderer.off(WINDOW_CHANNEL.acceptTab, forward);
    },
  },
  settings: {
    read: () => ipcRenderer.invoke(SETTINGS_CHANNEL.read),
    write: (key: string, value: unknown) => ipcRenderer.invoke(SETTINGS_CHANNEL.write, key, value),
    subscribe: (listener: (record: unknown) => void) => {
      const forward = (_event: unknown, record: unknown): void => listener(record);

      ipcRenderer.on(SETTINGS_CHANNEL.changed, forward);

      return () => ipcRenderer.off(SETTINGS_CHANNEL.changed, forward);
    },
    fonts: () => ipcRenderer.invoke(SETTINGS_CHANNEL.fonts),
  },
});

ipcRenderer.on(PORT_CHANNEL, (event) =>
  window.postMessage({ channel: PORT_CHANNEL }, "*", event.ports),
);
