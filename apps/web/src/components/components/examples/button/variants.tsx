import { Button } from "@nyte-ai/ui/button";

export function Component() {
  return (
    <>
      <Button variant="solid">Solid</Button>
      <Button variant="outline">Outline</Button>
      <Button variant="solid" tone="primary">
        Primary
      </Button>
      <Button variant="solid" tone="danger">
        Danger
      </Button>
      <Button>Ghost</Button>
      <span>
        Asked by{" "}
        <Button variant="link" onClick={() => {}}>
          Design Review
        </Button>
      </span>
    </>
  );
}
