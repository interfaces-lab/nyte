import { Button } from "@nyte-ai/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@nyte-ai/ui/tooltip";

export function Component() {
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger render={<Button variant="outline">Search Commands</Button>} />
        <TooltipContent side="bottom" shortcut={["⌘", "K"]}>
          Search Commands
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
