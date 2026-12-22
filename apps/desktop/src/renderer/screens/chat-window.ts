import { createContext } from "react";
import { browserBridge } from "../browser/browser-bridge.ts";
import type { ReferenceOpener } from "../composer/reference-opener.tsx";
import { workbenchReferenceOpener } from "../editor/reference-opener.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { openUrl } from "../browser/browser-kind.ts";
import { openFile } from "../editor/open-file.ts";
import { openChatChanges } from "../workbench/commands.ts";

export interface ChatWindow {
  readonly workbench: boolean;
  readonly openChanges: (
    folder: string,
    roots: readonly (string | undefined)[],
    path: string | null,
  ) => void;
  readonly openFile: (
    folder: string,
    path: string,
    lines: { readonly start: number; readonly end: number } | undefined,
    kind: "file" | "folder",
  ) => void;
  readonly openUrl: (folder: string, url: string) => void;
  readonly referenceOpener: (folder: string) => ReferenceOpener;
}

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

export const ChatWindowContext = createContext<ChatWindow>(workbenchChatWindow);
