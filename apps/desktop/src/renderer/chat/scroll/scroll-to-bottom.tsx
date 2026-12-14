import { Button } from "@nyte-ai/ui/button";
import { Icon } from "@nyte-ai/ui/icon";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { transcriptStyles } from "../transcript.stylex.ts";

/**
 * The scroll-to-bottom button of the composer dock, centred just above the positioned box it is
 * in. The transcript shows it once the view is more than 60px from the end.
 */
export function ScrollToBottom({ onClick }: { readonly onClick: () => void }): ReactElement {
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
              aria-label="Scroll to bottom"
              tabIndex={-1}
              onClick={onClick}
            >
              <Icon name="arrow-down" size="sm" />
            </Button>
          }
        />
        <TooltipContent side="top">Scroll to bottom</TooltipContent>
      </Tooltip>
    </div>
  );
}
