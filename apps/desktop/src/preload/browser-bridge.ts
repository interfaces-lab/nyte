import { contextBridge, ipcRenderer } from "electron";
import type { IpcRendererEvent } from "electron";
import { BROWSER_CHANNELS } from "../shared/browser-contract.ts";
import type { BrowserBridge, BrowserEvent } from "../shared/browser-contract.ts";

const browser: BrowserBridge = {
  open: (input) => ipcRenderer.invoke(BROWSER_CHANNELS.open, input),
  navigate: (input) => ipcRenderer.invoke(BROWSER_CHANNELS.navigate, input),
  close: (input) => ipcRenderer.invoke(BROWSER_CHANNELS.close, input),
  design: (input) => ipcRenderer.invoke(BROWSER_CHANNELS.design, input),
  setFocus: (message) => ipcRenderer.send(BROWSER_CHANNELS.setFocus, message),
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
