import { contextBridge, ipcRenderer } from "electron";
import { CODE_PORT_CHANNEL } from "./port-channel.ts";
import { CODE_SETTINGS_CHANNEL } from "./settings-channel.ts";

contextBridge.exposeInMainWorld("nyteCode", {
  platform: process.platform,
  openPort: () => ipcRenderer.send(CODE_PORT_CHANNEL),
  settings: {
    read: () => ipcRenderer.invoke(CODE_SETTINGS_CHANNEL.read),
    write: (key: string, value: unknown) =>
      ipcRenderer.invoke(CODE_SETTINGS_CHANNEL.write, key, value),
    subscribe: (listener: (record: unknown) => void) => {
      const forward = (_event: unknown, record: unknown): void => listener(record);

      ipcRenderer.on(CODE_SETTINGS_CHANNEL.changed, forward);

      return () => ipcRenderer.off(CODE_SETTINGS_CHANNEL.changed, forward);
    },
    fonts: () => ipcRenderer.invoke(CODE_SETTINGS_CHANNEL.fonts),
  },
});

ipcRenderer.on(CODE_PORT_CHANNEL, (event) =>
  window.postMessage({ channel: CODE_PORT_CHANNEL }, "*", event.ports),
);
