import { contextBridge, ipcRenderer } from "electron";
import type { IpcRendererEvent } from "electron";
import { SHELL_CHANNELS } from "../shared/bridge-contract.ts";
import { CODE_CHANNELS } from "../shared/code-contract.ts";
import type {
  CodeAcceptTab,
  CodeBridge,
  CodeDragHover,
  CodeMenuCommand,
} from "../shared/code-contract.ts";

const code: CodeBridge = {
  open: (folder, landing) => ipcRenderer.send(CODE_CHANNELS.open, folder, landing),
  openNyte: (chat) => ipcRenderer.send(CODE_CHANNELS.openNyte, chat),
  openSettings: (page) => ipcRenderer.send(SHELL_CHANNELS.openSettings, page),
  openFolder: () => ipcRenderer.invoke(CODE_CHANNELS.openFolder),
  onCommand: (listener) => {
    const forward = (_event: IpcRendererEvent, command: CodeMenuCommand): void => listener(command);

    ipcRenderer.on(CODE_CHANNELS.command, forward);

    return () => ipcRenderer.off(CODE_CHANNELS.command, forward);
  },
  onOpenFile: (listener) => {
    const forward = (_event: IpcRendererEvent, path: string, line?: number): void =>
      listener(path, line);

    ipcRenderer.on(CODE_CHANNELS.openFile, forward);

    return () => ipcRenderer.off(CODE_CHANNELS.openFile, forward);
  },
  onShowChat: (listener) => {
    const forward = (_event: IpcRendererEvent, chat: string): void => listener(chat);

    ipcRenderer.on(CODE_CHANNELS.showChat, forward);

    return () => ipcRenderer.off(CODE_CHANNELS.showChat, forward);
  },
  closing: () => ipcRenderer.sendSync(CODE_CHANNELS.closing) === true,
  windows: {
    dragMove: (payload) => ipcRenderer.send(CODE_CHANNELS.dragMove, payload),
    dragCancel: (dragId) => ipcRenderer.send(CODE_CHANNELS.dragCancel, dragId),
    commitDrop: (payload) => ipcRenderer.invoke(CODE_CHANNELS.commitDrop, payload),
    closeWindow: () => ipcRenderer.send(CODE_CHANNELS.closeWindow),
    newWindow: () => ipcRenderer.send(CODE_CHANNELS.newWindow),
    onDragHover: (listener) => {
      const forward = (_event: IpcRendererEvent, hover: CodeDragHover | null): void =>
        listener(hover);

      ipcRenderer.on(CODE_CHANNELS.dragHover, forward);

      return () => ipcRenderer.off(CODE_CHANNELS.dragHover, forward);
    },
    onAcceptTab: (listener) => {
      const forward = (_event: IpcRendererEvent, accept: CodeAcceptTab): void => listener(accept);

      ipcRenderer.on(CODE_CHANNELS.acceptTab, forward);

      return () => ipcRenderer.off(CODE_CHANNELS.acceptTab, forward);
    },
  },
};

contextBridge.exposeInMainWorld("nyteCode", code);
