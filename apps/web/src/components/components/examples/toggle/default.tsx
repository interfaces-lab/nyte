import { Toggle } from "@nyte-ai/ui/toggle";
import { useState } from "react";

export function Component() {
  const [pinned, setPinned] = useState(true);

  return (
    <>
      <Toggle iconOnly icon="pin" aria-label="Pin" pressed={pinned} onPressedChange={setPinned} />
      <Toggle icon="eye" defaultPressed>
        Preview
      </Toggle>
    </>
  );
}
