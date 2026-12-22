import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useEffectEvent } from "react";
import { getShellBridge } from "../lib/shell-bridge.ts";
import type { ShellMenuCommand } from "../lib/shell-bridge.ts";
import { resolveLayoutShortcut } from "./chat-layout.ts";
import type { ChatLayoutAction } from "./chat-layout.ts";

/** What the window does for each app menu command and keyboard shortcut. */
export interface WindowCommands {
  readonly onMenuCommand: (command: ShellMenuCommand) => void;
  readonly onLayoutAction: (action: ChatLayoutAction) => void;
  /** A folder or file opened in Nyte from Finder, the Dock, or `open`. */
  readonly onOpenFolder: (folder: string, file?: string) => void;
}

const SHORTCUT_COMMANDS: Readonly<Record<string, ShellMenuCommand>> = {
  n: "new-chat",
  b: "toggle-sidebar",
  k: "search",
  l: "focus-composer",
  ",": "settings",
};

/**
 * Routes the shell's menu commands and the window's keyboard shortcuts to `commands`. In a
 * browser, where no shell menu exists, the shortcuts alone cover the same commands.
 */
export function useWindowCommands(commands: WindowCommands, mac: boolean): void {
  const runMenuCommand = useEffectEvent(commands.onMenuCommand);
  const runLayoutAction = useEffectEvent(commands.onLayoutAction);
  const openFolder = useEffectEvent(commands.onOpenFolder);

  useMountEffect(() => {
    const offMenu = getShellBridge().onMenuCommand((command) => runMenuCommand(command));
    const offOpenFolder = getShellBridge().onOpenFolder((folder, file) => openFolder(folder, file));

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.isComposing) return;
      const layoutAction = resolveLayoutShortcut(event, mac);
      if (layoutAction !== undefined) {
        event.preventDefault();
        runLayoutAction(layoutAction);
        return;
      }
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      const command = SHORTCUT_COMMANDS[event.key.toLowerCase()];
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
