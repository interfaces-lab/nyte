import { Button } from "@nyte-ai/ui/button";
import { PanelToggleIcon } from "@nyte-ai/ui/icon";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { Toggle } from "@nyte-ai/ui/toggle";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { toggleWorkbench } from "./commands.ts";
import { useWorkbenchViewState, workbench } from "./store.ts";

const styles = create({
  controls: { display: "inline-flex", alignItems: "center", gap: space.px },
});

/**
 * The titlebar's workbench controls: Maximize or Restore while it is open, and the old
 * `PanelToggle` with `id="workbench-toggle"`, which shows or hides the chat folder's workbench
 * panel, as ⌘⌥B does.
 */
export function WorkbenchToggle({
  folder,
  mac,
}: {
  readonly folder: string;
  readonly mac: boolean;
}): ReactElement {
  const view = useWorkbenchViewState(folder);
  const open = view.expanded;

  return (
    <span {...props(styles.controls)}>
      {open && view.tabs.length > 0 && (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                iconOnly
                icon={view.maximized ? "minimize" : "expand"}
                aria-label={view.maximized ? "Restore workbench" : "Maximize workbench"}
                aria-pressed={view.maximized}
                title={undefined}
                onClick={() => workbench.dispatch(folder, { kind: "toggle-maximized" })}
              />
            }
          />
          <TooltipContent>
            {view.maximized ? "Restore Workbench" : "Maximize Workbench"}
          </TooltipContent>
        </Tooltip>
      )}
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
    </span>
  );
}
