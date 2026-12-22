import { fileActions } from "./file-store.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";

export async function openCode(folder: string | undefined): Promise<void> {
  if (folder === undefined) {
    const picked = await getShellBridge().pickFolder();

    if (picked !== null) window.nyteCode?.open(picked);

    return;
  }
  window.nyteCode?.open(folder, fileActions.shownPlace(folder));
}
