import { createContext } from "react";
import { browserBridge } from "../browser/browser-bridge.ts";
import type { ReferenceOpener } from "../composer/reference-opener.tsx";
import { workbenchReferenceOpener } from "../editor/reference-opener.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { openChatChanges, openFile, openUrl } from "../workbench/commands.ts";

/** What the window around a chat screen opens for it. */
export interface ChatWindow {
  /** Whether the window has the folder's workbench (Side Chat tab and job terminals). */
  readonly workbench: boolean;
  /** Opens the Files Changed card's Review, or one changed file in it. */
  readonly openChanges: (
    folder: string,
    roots: readonly (string | undefined)[],
    path: string | null,
  ) => void;
  /** Opens a file or folder named by a tool line or path:line link. */
  readonly openFile: (
    folder: string,
    path: string,
    lines: { readonly start: number; readonly end: number } | undefined,
    kind: "file" | "folder",
  ) => void;
  /** Opens a link in the transcript. */
  readonly openUrl: (folder: string, url: string) => void;
  /** Opens an @-mention or excerpt in a message. */
  readonly referenceOpener: (folder: string) => ReferenceOpener;
}

/** The Nyte app's windows: everything opens in the chat folder's workbench. */
export const workbenchChatWindow: ChatWindow = {
  workbench: true,
  openChanges: openChatChanges,
  openFile,
  openUrl: (folder, url) => {
    if (browserBridge() === undefined) {
      void getShellBridge()
        .openExternal(url)
        .catch(() => undefined);
    } else openUrl(folder, url);
  },
  referenceOpener: workbenchReferenceOpener,
};

/** The window around the chat screens below it. The Nyte app's workbench window by default. */
export const ChatWindowContext = createContext<ChatWindow>(workbenchChatWindow);
