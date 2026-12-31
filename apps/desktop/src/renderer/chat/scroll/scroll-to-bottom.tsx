import { Button } from "@nyte-ai/ui/button";
import { ControlScope } from "@nyte-ai/ui/control-scope";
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
      <ControlScope shape="pill" size="md">
        <Tooltip>
          <TooltipTrigger
            render={
              <Button variant="outline" iconOnly aria-label={label} tabIndex={-1} onClick={onClick}>
                <Icon name="arrow-down" size="sm" />
              </Button>
            }
          />
          <TooltipContent side="top">{label}</TooltipContent>
        </Tooltip>
      </ControlScope>
      {unread && <span {...props(transcriptStyles.scrollUnread)} />}
    </div>
  );
}
