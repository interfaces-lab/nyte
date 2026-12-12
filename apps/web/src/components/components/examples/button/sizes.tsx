import { Button } from "@nyte-ai/ui/button";

export function Component() {
  return (
    <>
      <Button variant="outline" size="2xs">
        2X Small
      </Button>
      <Button variant="outline" size="xs">
        Extra Small
      </Button>
      <Button variant="outline" size="sm">
        Small
      </Button>
      <Button variant="outline">Medium</Button>
      <Button variant="outline" size="lg">
        Large
      </Button>
      <Button variant="outline" size="xl">
        Extra Large
      </Button>
    </>
  );
}
