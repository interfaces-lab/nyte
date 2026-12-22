import { contextBridge, ipcRenderer } from "electron";
import type { IpcRendererEvent } from "electron";
import { BROWSER_CHANNELS } from "../shared/browser-contract.ts";
import type { BrowserBridge, BrowserEvent } from "../shared/browser-contract.ts";

const browser: BrowserBridge = {
  open: (input) => ipcRenderer.invoke(BROWSER_CHANNELS.open, input),
  navigate: (input) => ipcRenderer.invoke(BROWSER_CHANNELS.navigate, input),
  menu: (input) => ipcRenderer.invoke(BROWSER_CHANNELS.menu, input),
  perform: (input) => ipcRenderer.invoke(BROWSER_CHANNELS.perform, input),
  close: (input) => ipcRenderer.invoke(BROWSER_CHANNELS.close, input),
  design: (input) => ipcRenderer.invoke(BROWSER_CHANNELS.design, input),
  share: (input) => ipcRenderer.invoke(BROWSER_CHANNELS.share, input),
  emulate: (input) => ipcRenderer.invoke(BROWSER_CHANNELS.emulate, input),
  excerpt: (input) => ipcRenderer.invoke(BROWSER_CHANNELS.excerpt, input),
  find: (input) => ipcRenderer.invoke(BROWSER_CHANNELS.find, input),
  cancelDownload: (input) => ipcRenderer.invoke(BROWSER_CHANNELS.cancelDownload, input),
  login: (input) => ipcRenderer.invoke(BROWSER_CHANNELS.login, input),
  history: (input) => ipcRenderer.invoke(BROWSER_CHANNELS.history, input),
  forgetHistory: (input) => ipcRenderer.invoke(BROWSER_CHANNELS.forgetHistory, input),
  shield: (input) => ipcRenderer.invoke(BROWSER_CHANNELS.shield, input),
  focusWindow: () => ipcRenderer.send(BROWSER_CHANNELS.focusWindow),
  setFocus: (message) => {
    if (message.focused) ipcRenderer.send(BROWSER_CHANNELS.focusWindow);
  },
  guests: () => ipcRenderer.invoke(BROWSER_CHANNELS.guests),
  attach: (input) => ipcRenderer.invoke(BROWSER_CHANNELS.attach, input),
  setShown: (message) => ipcRenderer.send(BROWSER_CHANNELS.setShown, message),
  onEvent(listener) {
    const wrapped = (_event: IpcRendererEvent, payload: BrowserEvent): void => listener(payload);

    ipcRenderer.on(BROWSER_CHANNELS.onEvent, wrapped);

    return () => {
      ipcRenderer.removeListener(BROWSER_CHANNELS.onEvent, wrapped);
    };
  },
};

contextBridge.exposeInMainWorld("nyteBrowser", browser);
