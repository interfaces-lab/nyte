import { Button } from "@nyte-ai/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@nyte-ai/ui/tooltip";

export function Component() {
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger
          render={<Button iconOnly icon="copy" aria-label="Copy output" title={undefined} />}
        />
        <TooltipContent shortcut={["⌘", "C"]}>Copy output</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger
          render={<Button iconOnly icon="new-chat" aria-label="New chat" title={undefined} />}
        />
        <TooltipContent shortcut={["⌘", "N"]}>New chat</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger
          render={<Button iconOnly icon="trash" aria-label="Delete session" title={undefined} />}
        />
        <TooltipContent shortcut={["⌘", "⌫"]}>Delete session</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
