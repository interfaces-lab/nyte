set -e
cat > src/contract/desktop-app.ts <<'TS'
export interface DesktopApp {
  readonly id: string;
  readonly name: string;
}

/** Reads the app a switch was asked for. */
export function parseDesktopApp(value: string): DesktopApp {
  const [id = "", name = ""] = value.split(":");

  return { id, name };
}
TS
cat > src/preload/index.ts <<'TS'
import { contextBridge, ipcRenderer } from "electron";
import { parseDesktopApp } from "../contract/desktop-app.ts";

contextBridge.exposeInMainWorld("nyte", {
  openChat: (id: string) => ipcRenderer.invoke("chat:open", id),
  switchApp: (app: string) => ipcRenderer.invoke("app:switch", parseDesktopApp(app)),
});
TS
