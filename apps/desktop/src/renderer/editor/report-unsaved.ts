import { getShellBridge } from "../lib/shell-bridge.ts";
import { hasUnsavedFiles, subscribeFiles } from "./file-store.ts";

/**
 * Tells the app whether this window's Editor holds text that isn't on disk, now and at each change,
 * so Nyte doesn't restart into an update over it. An app too old to ask is told nothing.
 */
export function reportUnsavedFiles(): void {
  const bridge = getShellBridge();

  if (bridge.setUnsaved === undefined) return;
  let told: boolean | undefined;

  const tell = (): void => {
    const unsaved = hasUnsavedFiles();

    if (unsaved === told) return;
    told = unsaved;
    bridge.setUnsaved?.(unsaved);
  };

  tell();
  subscribeFiles(tell);
}
