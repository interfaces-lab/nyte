import { Button } from "@nyte-ai/ui/button";
import { PanelToggleIcon } from "@nyte-ai/ui/icon";
import { useState } from "react";

export function Component() {
  const [visible, setVisible] = useState(true);

  return (
    <Button
      iconOnly
      aria-label={visible ? "Hide sidebar" : "Show sidebar"}
      onClick={() => setVisible(!visible)}
    >
      <PanelToggleIcon side="left" visible={visible} />
    </Button>
  );
}
