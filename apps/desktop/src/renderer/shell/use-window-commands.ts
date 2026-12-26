import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useEffectEvent } from "react";
import { getShellBridge } from "../lib/shell-bridge.ts";
import type { ShellMenuCommand } from "../lib/shell-bridge.ts";
import { resolveLayoutShortcut } from "./chat-layout.ts";
import type { ChatLayoutAction } from "./chat-layout.ts";

export interface WindowCommands {
  readonly onMenuCommand: (command: ShellMenuCommand) => void;
  readonly onLayoutAction: (action: ChatLayoutAction) => void;
  readonly onOpenFolder: (folder: string, file?: string) => void;
}

const SHORTCUT_COMMANDS: Readonly<Record<string, ShellMenuCommand>> = {
  n: "new-chat",
  b: "toggle-sidebar",
  k: "search",
  l: "focus-composer",
  o: "open-folder",
  ",": "settings",
};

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
