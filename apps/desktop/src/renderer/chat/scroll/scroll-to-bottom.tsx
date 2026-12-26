import { Button } from "@nyte-ai/ui/button";
import { Icon } from "@nyte-ai/ui/icon";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { transcriptStyles } from "../transcript.stylex.ts";

export function ScrollToBottom({
  unread = false,
  onClick,
}: {
  readonly unread?: boolean;
  readonly onClick: () => void;
}): ReactElement {
  const label = unread ? "Scroll to new messages" : "Scroll to bottom";

  return (
    <div
      aria-hidden
      data-slot="scroll-to-bottom"
      data-scroll-shown="false"
      {...props(transcriptStyles.scrollButton)}
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="outline"
              pill
              iconOnly
              aria-label={label}
              tabIndex={-1}
              onClick={onClick}
            >
              <Icon name="arrow-down" size="sm" />
            </Button>
          }
        />
        <TooltipContent side="top">{label}</TooltipContent>
      </Tooltip>
      {unread && <span {...props(transcriptStyles.scrollUnread)} />}
    </div>
  );
}
