import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useEffectEvent } from "react";
import { getShellBridge } from "../lib/shell-bridge.ts";
import type { ShellMenuCommand } from "../lib/shell-bridge.ts";
import { resolveTabShortcut } from "./tab-state.ts";
import type { TabAction } from "./tab-state.ts";

/** What the window does for each app menu command and keyboard shortcut. */
export interface WindowCommands {
  readonly onMenuCommand: (command: ShellMenuCommand) => void;
  readonly onTabAction: (action: TabAction) => void;
  /** A folder opened in Nyte from Finder or the Dock. */
  readonly onOpenFolder: (folder: string) => void;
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
  const runTabAction = useEffectEvent(commands.onTabAction);
  const openFolder = useEffectEvent(commands.onOpenFolder);

  useMountEffect(() => {
    const offMenu = getShellBridge().onMenuCommand((command) => runMenuCommand(command));
    const offOpenFolder = getShellBridge().onOpenFolder((folder) => openFolder(folder));

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.isComposing) return;
      const tabAction = resolveTabShortcut(event, mac);
      if (tabAction !== undefined) {
        event.preventDefault();
        runTabAction(tabAction);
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
