import { Button } from "@nyte-ai/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@nyte-ai/ui/tooltip";

export function Component() {
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger render={<Button variant="outline">Start</Button>} />
        <TooltipContent side="bottom" align="start">
          Aligned to start
        </TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger render={<Button variant="outline">Center</Button>} />
        <TooltipContent side="bottom" align="center">
          Aligned to center
        </TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger render={<Button variant="outline">End</Button>} />
        <TooltipContent side="bottom" align="end">
          Aligned to end
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
