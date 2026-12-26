import { fileActions } from "./file-store.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";

export async function openCode(
  folder: string | undefined,
  pick: () => Promise<string | null> = () => getShellBridge().pickFolder(),
): Promise<void> {
  if (folder === undefined) {
    const picked = await pick();

    if (picked !== null) window.nyteCode?.open(picked);

    return;
  }
  window.nyteCode?.open(folder, fileActions.shownPlace(folder));
}
