import { getShellBridge } from "../lib/shell-bridge.ts";
import { hasUnsavedFiles, subscribeFiles } from "./file-store.ts";

export function reportUnsavedFiles(): void {
  const bridge = getShellBridge();

  let told: boolean | undefined;

  const tell = (): void => {
    const unsaved = hasUnsavedFiles();

    if (unsaved === told) return;
    told = unsaved;
    bridge.setUnsaved(unsaved);
  };

  tell();
  subscribeFiles(tell);
}
