import { Badge } from "@nyte-ai/ui/badge";
import { Stack } from "@nyte-ai/ui/stack";

export function Component() {
  return (
    <Stack direction="row" gap={2} wrap>
      <Badge tone="info" dot>
        Running
      </Badge>
      <Badge dot>Queued</Badge>
    </Stack>
  );
}
