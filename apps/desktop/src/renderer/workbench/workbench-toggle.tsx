import { Button } from "@nyte-ai/ui/button";
import { PanelToggleIcon } from "@nyte-ai/ui/icon";
import { Toggle } from "@nyte-ai/ui/toggle";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import type { ReactElement } from "react";
import { toggleWorkbench } from "./commands.ts";
import { useWorkbenchViewState, workbench } from "./store.ts";

/**
 * A chat pane's switch for its folder's workbench panel, the old `PanelToggle`: it shows or hides
 * the panel, as ⌘⌥B does. The focused pane's is the `primary` one and carries
 * `id="workbench-toggle"`, where the focus goes when the panel's last tab closes.
 */
export function WorkbenchToggle({
  folder,
  mac,
  primary,
}: {
  readonly folder: string;
  readonly mac: boolean;
  readonly primary: boolean;
}): ReactElement {
  const open = useWorkbenchViewState(folder).expanded;

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Toggle
            id={primary ? "workbench-toggle" : undefined}
            size="sm"
            iconOnly
            indicator="glyph"
            aria-label={open ? "Close workbench panel" : "Open workbench panel"}
            aria-keyshortcuts={mac ? "Meta+Alt+B" : "Control+Alt+B"}
            pressed={open}
            onPressedChange={() => toggleWorkbench(folder)}
          >
            <PanelToggleIcon side="right" visible={open} size="sm" />
          </Toggle>
        }
      />
      <TooltipContent shortcut={mac ? ["⌘", "⌥", "B"] : ["Ctrl", "Alt", "B"]}>
        {open ? "Close Workbench Panel" : "Open Workbench Panel"}
      </TooltipContent>
    </Tooltip>
  );
}

/** The open panel's own controls, at the end of its header: Maximize or Restore, and Close. */
export function WorkbenchPanelActions({ folder }: { readonly folder: string }): ReactElement {
  const view = useWorkbenchViewState(folder);

  return (
    <>
      {view.tabs.length > 0 && (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                size="sm"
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
            <Button
              size="sm"
              iconOnly
              icon="x"
              aria-label="Close workbench"
              title={undefined}
              onClick={() => toggleWorkbench(folder)}
            />
          }
        />
        <TooltipContent>Close Workbench</TooltipContent>
      </Tooltip>
    </>
  );
}
