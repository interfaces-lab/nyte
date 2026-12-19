import type { IdChat } from "@nyte-ai/sdk/server";
import { fileActions } from "../editor/file-store.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";

/**
 * Shows `folder` in Nyte Code, over this window, with `chat` docked and the workbench's shown file
 * open at its caret line. With no folder yet, asks for one, and brings nothing.
 */
export async function openCode(folder: string | undefined, chat?: IdChat): Promise<void> {
  if (folder === undefined) {
    const picked = await getShellBridge().pickFolder();

    if (picked !== null) window.nyteCode?.open(picked);

    return;
  }
  window.nyteCode?.open(folder, { chat, file: fileActions.shownPlace(folder) });
}
