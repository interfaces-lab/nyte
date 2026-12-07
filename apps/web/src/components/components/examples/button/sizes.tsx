import { Button } from "@nyte-ai/ui/button";

export function Component() {
  return (
    <>
      <Button variant="outline" size="xs">
        Extra small
      </Button>
      <Button variant="outline" size="sm">
        Small
      </Button>
      <Button variant="outline">Medium</Button>
      <Button variant="outline" size="lg">
        Large
      </Button>
      <Button variant="outline" size="xl">
        Extra large
      </Button>
    </>
  );
}
