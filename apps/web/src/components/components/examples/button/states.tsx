import { Button } from "@nyte-ai/ui/button";

export function Component() {
  return (
    <>
      <Button variant="solid">Default</Button>
      <Button variant="solid" loading>
        Loading
      </Button>
      <Button variant="solid" disabled>
        Disabled
      </Button>
      <Button variant="outline">Default</Button>
      <Button variant="outline" loading>
        Loading
      </Button>
      <Button variant="outline" disabled disabledReason="No changes to save">
        Disabled
      </Button>
    </>
  );
}
