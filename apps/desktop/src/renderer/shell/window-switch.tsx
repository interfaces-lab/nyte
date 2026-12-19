import type { IconName } from "@nyte-ai/ui/icon";
import { Toggle } from "@nyte-ai/ui/toggle";
import { ToggleGroup } from "@nyte-ai/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import type { ReactElement } from "react";

/** The two kinds of app window the switch moves between. */
export type AppWindow = "nyte" | "code";

const HALVES: readonly {
  readonly value: AppWindow;
  readonly icon: IconName;
  readonly label: string;
  readonly key: string;
}[] = [
  { value: "nyte", icon: "moon", label: "Nyte", key: "1" },
  { value: "code", icon: "code-brackets", label: "Nyte Code", key: "2" },
];

/**
 * The Nyte | Code switch at the head of both windows' sidebars. The half for `here` shows pressed.
 * Pressing the other half calls `onSwitch`, which goes to that window and brings the work along.
 */
export function WindowSwitch({
  here,
  mac,
  onSwitch,
}: {
  readonly here: AppWindow;
  readonly mac: boolean;
  readonly onSwitch: () => void;
}): ReactElement {
  return (
    <ToggleGroup
      aria-label="Window"
      value={[here]}
      onValueChange={(value) => {
        if (value[0] !== undefined && value[0] !== here) onSwitch();
      }}
    >
      {HALVES.map((half) => (
        <Tooltip key={half.value}>
          <TooltipTrigger
            render={
              <Toggle
                value={half.value}
                size="xs"
                iconOnly
                icon={half.icon}
                aria-label={half.label}
                aria-keyshortcuts={`Control+Shift+${half.key}`}
              />
            }
          />
          <TooltipContent shortcut={mac ? ["⌃", "⇧", half.key] : ["Ctrl", "Shift", half.key]}>
            {half.label}
          </TooltipContent>
        </Tooltip>
      ))}
    </ToggleGroup>
  );
}
