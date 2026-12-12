import { PanelToggleIcon } from "@nyte-ai/ui/icon";
import { Toggle } from "@nyte-ai/ui/toggle";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import type { ReactElement } from "react";
import { toggleWorkbench } from "./commands.ts";
import { useWorkbenchViewState } from "./store.ts";

/**
 * The titlebar's workbench toggle, the old `PanelToggle` with `id="workbench-toggle"`: it shows or
 * hides the chat folder's workbench panel, as ⌘⌥B does.
 */
export function WorkbenchToggle({
  folder,
  mac,
}: {
  readonly folder: string;
  readonly mac: boolean;
}): ReactElement {
  const open = useWorkbenchViewState(folder).expanded;

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Toggle
            id="workbench-toggle"
            iconOnly
            indicator="glyph"
            aria-label={open ? "Close workbench panel" : "Open workbench panel"}
            aria-keyshortcuts={mac ? "Meta+Alt+B" : "Control+Alt+B"}
            pressed={open}
            onPressedChange={() => toggleWorkbench(folder)}
          >
            <PanelToggleIcon side="right" visible={open} />
          </Toggle>
        }
      />
      <TooltipContent shortcut={mac ? ["⌘", "⌥", "B"] : ["Ctrl", "Alt", "B"]}>
        {open ? "Close Workbench Panel" : "Open Workbench Panel"}
      </TooltipContent>
    </Tooltip>
  );
}
