import type { IdChat } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import type { ReactElement } from "react";
import { getShellBridge } from "../lib/shell-bridge.ts";

/**
 * Shows `folder` in Nyte Code: the window already on it, or a new one beside this window, with
 * `chat`, a chat of that folder, docked beside the editor. With no folder yet, asks for one.
 */
export async function openCode(folder: string | undefined, chat?: IdChat): Promise<void> {
  const target = folder ?? (await getShellBridge().pickFolder());

  if (target !== null) window.nyteCode?.open(target, folder === undefined ? undefined : chat);
}

/** The window head's switch to Nyte Code, the editor, on the focused chat's folder and that chat. */
export function OpenCodeButton({
  folder,
  chat,
}: {
  readonly folder: string | undefined;
  readonly chat?: IdChat;
}): ReactElement | null {
  if (window.nyteCode === undefined) return null;

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            iconOnly
            icon="code-brackets"
            aria-label="Open in Nyte Code"
            aria-keyshortcuts="Control+Shift+2"
            title={undefined}
            onClick={() => void openCode(folder, chat)}
          />
        }
      />
      <TooltipContent shortcut={["⌃", "⇧", "2"]}>Open in Nyte Code</TooltipContent>
    </Tooltip>
  );
}
