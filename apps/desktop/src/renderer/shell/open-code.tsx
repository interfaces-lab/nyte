import { Button } from "@nyte-ai/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import type { ReactElement } from "react";
import { getShellBridge } from "../lib/shell-bridge.ts";

/** Shows `folder` in Nyte Code: the window already on it, or a new one beside this window. With no folder yet, asks for one. */
export async function openCode(folder: string | undefined): Promise<void> {
  const target = folder ?? (await getShellBridge().pickFolder());

  if (target !== null) window.nyteCode?.open(target);
}

/** The window head's switch to Nyte Code, the editor, on the focused chat's folder. */
export function OpenCodeButton({
  folder,
}: {
  readonly folder: string | undefined;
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
            onClick={() => void openCode(folder)}
          />
        }
      />
      <TooltipContent shortcut={["⌃", "⇧", "2"]}>Open in Nyte Code</TooltipContent>
    </Tooltip>
  );
}
