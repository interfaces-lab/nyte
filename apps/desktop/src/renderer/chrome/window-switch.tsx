import { Button } from "@nyte-ai/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import type { ReactElement } from "react";

export type AppWindow = "nyte" | "code";

const OTHER = {
  nyte: { icon: "code-brackets", label: "Nyte Code", key: "2" },
  code: { icon: "moon", label: "Nyte", key: "1" },
} as const;

/** One button that opens the other window, drawn with that window's mark. */
export function WindowSwitch({
  here,
  mac,
  onSwitch,
}: {
  readonly here: AppWindow;
  readonly mac: boolean;
  readonly onSwitch: () => void;
}): ReactElement {
  const other = OTHER[here];

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            iconOnly
            icon={other.icon}
            aria-label={`Switch to ${other.label}`}
            aria-keyshortcuts={`Control+Shift+${other.key}`}
            onClick={onSwitch}
          />
        }
      />
      <TooltipContent shortcut={mac ? ["⌃", "⇧", other.key] : ["Ctrl", "Shift", other.key]}>
        Switch to {other.label}
      </TooltipContent>
    </Tooltip>
  );
}
