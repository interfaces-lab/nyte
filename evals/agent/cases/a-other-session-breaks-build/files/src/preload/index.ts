import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("nyte", {
  openChat: (id: string) => ipcRenderer.invoke("chat:open", id),
});
