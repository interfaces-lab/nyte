import { contextBridge, ipcRenderer } from "electron";
import type { IpcRendererEvent } from "electron";
import { HOSTS_CHANNELS } from "../shared/hosts-contract.ts";
import type { HostsBridge, HostsStart, PairingStep, ShellHost } from "../shared/hosts-contract.ts";

// WARNING: read before the page runs, which picks its theme and what it offers by the answer.
const { current, preferences }: HostsStart = ipcRenderer.sendSync(
  HOSTS_CHANNELS.start,
  location.origin,
);

const hosts: HostsBridge = {
  current,
  preferences,
  sharePreference: (key, value) => ipcRenderer.send(HOSTS_CHANNELS.sharePreference, key, value),
  onPreference: (listener) => {
    const forward = (_event: IpcRendererEvent, key: string, value: string): void =>
      listener(key, value);

    ipcRenderer.on(HOSTS_CHANNELS.onPreference, forward);

    return () => ipcRenderer.off(HOSTS_CHANNELS.onPreference, forward);
  },
  list: () => ipcRenderer.invoke(HOSTS_CHANNELS.list),
  onChange: (listener) => {
    const forward = (_event: IpcRendererEvent, next: readonly ShellHost[]): void => listener(next);

    ipcRenderer.on(HOSTS_CHANNELS.onChange, forward);

    return () => ipcRenderer.off(HOSTS_CHANNELS.onChange, forward);
  },
  show: (host, chat) => ipcRenderer.invoke(HOSTS_CHANNELS.show, host, chat),
  pair: (link) => ipcRenderer.invoke(HOSTS_CHANNELS.pair, link),
  onPairing: (listener) => {
    const forward = (_event: IpcRendererEvent, step: PairingStep): void => listener(step);

    ipcRenderer.on(HOSTS_CHANNELS.onPairing, forward);

    return () => ipcRenderer.off(HOSTS_CHANNELS.onPairing, forward);
  },
  cancelPairing: () => ipcRenderer.send(HOSTS_CHANNELS.cancelPairing),
  remove: (host) => ipcRenderer.invoke(HOSTS_CHANNELS.remove, host),
  changesHere: (folder) => ipcRenderer.invoke(HOSTS_CHANNELS.changesHere, folder),
  bring: (input) => ipcRenderer.invoke(HOSTS_CHANNELS.bring, input),
  moveChat: (input) => ipcRenderer.invoke(HOSTS_CHANNELS.moveChat, input),
  clone: (input) => ipcRenderer.invoke(HOSTS_CHANNELS.clone, input),
  land: (folder) => ipcRenderer.invoke(HOSTS_CHANNELS.land, folder),
  apply: (input) => ipcRenderer.invoke(HOSTS_CHANNELS.apply, input),
};

contextBridge.exposeInMainWorld("nyteHosts", hosts);

/** Whether the page shows another machine's server, whose files aren't on this one. */
export const onAnotherHost = current !== null;
