import { Button } from "@nyte-ai/ui/button";

export function Component() {
  return (
    <>
      <Button variant="solid" icon="plus">
        New chat
      </Button>
      <Button variant="solid" iconEnd="arrow-right">
        Continue
      </Button>
      <Button variant="outline" icon="git-branch">
        Branch
      </Button>
      <Button variant="solid" tone="primary" iconEnd="arrow-right">
        Primary
      </Button>
      <Button variant="outline" iconEnd="chevron-down">
        Narrow icon
      </Button>
    </>
  );
}
