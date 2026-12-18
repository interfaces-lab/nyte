import { Stack } from "@nyte-ai/ui/stack";
import { Text } from "@nyte-ai/ui/text";

export function Component() {
  return (
    <Stack gap={1}>
      <Text>Primary</Text>
      <Text tone="secondary">Secondary</Text>
      <Text tone="tertiary">Tertiary</Text>
      <Text tone="info">Deploying</Text>
      <Text tone="success">Tests passed</Text>
      <Text tone="warning">2 warnings</Text>
      <Text tone="danger">Build failed</Text>
    </Stack>
  );
}
