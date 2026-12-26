import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useEffectEvent } from "react";
import { getShellBridge } from "../lib/shell-bridge.ts";
import type { ShellMenuCommand } from "../lib/shell-bridge.ts";
import { freeKey, primaryModifier } from "../lib/window-keys.ts";
import { resolveLayoutShortcut } from "./chat-layout.ts";
import type { ChatLayoutAction } from "./chat-layout.ts";

export interface WindowCommands {
  readonly onMenuCommand: (command: ShellMenuCommand) => void;
  readonly onLayoutAction: (action: ChatLayoutAction) => void;
  readonly onOpenFolder: (folder: string, file?: string) => void;
}

const SHORTCUTS: Readonly<Record<string, ShellMenuCommand>> = {
  n: "new-chat",
  b: "toggle-sidebar",
  k: "search",
  l: "focus-composer",
  o: "open-folder",
  ",": "settings",
};

function menuShortcut(event: KeyboardEvent, mac: boolean): ShellMenuCommand | undefined {
  if (!freeKey(event) || !primaryModifier(event, mac) || event.altKey) return undefined;
  const key = event.key.toLowerCase();

  // WARNING: macOS gives ⇧⌘A to a service of Terminal's while text is selected, and asks it before the File menu.
  if (event.shiftKey) return key === "a" ? "archive-chat" : undefined;

  return Object.hasOwn(SHORTCUTS, key) ? SHORTCUTS[key] : undefined;
}

export function useWindowCommands(commands: WindowCommands, mac: boolean): void {
  const runMenuCommand = useEffectEvent(commands.onMenuCommand);
  const runLayoutAction = useEffectEvent(commands.onLayoutAction);
  const openFolder = useEffectEvent(commands.onOpenFolder);

  useMountEffect(() => {
    const offMenu = getShellBridge().onMenuCommand((command) => runMenuCommand(command));
    const offOpenFolder = getShellBridge().onOpenFolder((folder, file) => openFolder(folder, file));

    const onKeyDown = (event: KeyboardEvent): void => {
      const layoutAction = resolveLayoutShortcut(event, mac);
      if (layoutAction !== undefined) {
        event.preventDefault();
        runLayoutAction(layoutAction);
        return;
      }
      const command = menuShortcut(event, mac);

      if (command === undefined) return;
      event.preventDefault();
      runMenuCommand(command);
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      offMenu();
      offOpenFolder();
      window.removeEventListener("keydown", onKeyDown);
    };
  });
}
