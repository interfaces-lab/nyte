import { Badge } from "@nyte-ai/ui/badge";
import { Stack } from "@nyte-ai/ui/stack";

export function Component() {
  return (
    <Stack direction="row" gap={2} wrap>
      <Badge>Draft</Badge>
      <Badge tone="info">Reviewing</Badge>
      <Badge tone="success">Passing</Badge>
      <Badge tone="warning">2 warnings</Badge>
      <Badge tone="danger">Failed</Badge>
    </Stack>
  );
}
