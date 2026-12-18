import { Stack } from "@nyte-ai/ui/stack";
import { Text } from "@nyte-ai/ui/text";

export function Component() {
  return (
    <Stack gap={2}>
      <Text size="2xl" weight="semibold" render={<h2 />}>
        Release notes
      </Text>
      <Text size="lg">Version 2.4 is ready to publish.</Text>
      <Text render={<p />}>The build passed and the package is signed.</Text>
      <Text size="sm" tone="secondary" tabular>
        Updated 12:04
      </Text>
    </Stack>
  );
}
