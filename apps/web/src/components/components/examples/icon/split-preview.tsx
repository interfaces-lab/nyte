import { Button } from "@nyte-ai/ui/button";
import { SplitPreviewIcon } from "@nyte-ai/ui/icon";

export function Component() {
  return (
    <>
      <Button iconOnly aria-label="Split right">
        <SplitPreviewIcon side="right" />
      </Button>
      <Button iconOnly aria-label="Split down">
        <SplitPreviewIcon side="down" />
      </Button>
    </>
  );
}
