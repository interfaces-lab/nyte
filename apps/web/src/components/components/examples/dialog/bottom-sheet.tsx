import { Button } from "@nyte-ai/ui/button";
import { Dialog } from "@nyte-ai/ui/dialog";
import { Stack } from "@nyte-ai/ui/stack";
import { SwitchField } from "@nyte-ai/ui/switch";
import { useState } from "react";

/** Shows preferences that take effect inside the sheet. */
export function Component() {
  const [wrap, setWrap] = useState(true);
  const [numbers, setNumbers] = useState(false);

  return (
    <Dialog.Root placement="bottom">
      <Dialog.Trigger render={<Button variant="outline">Editor Preferences</Button>} />
      <Dialog.Popup>
        <Dialog.Handle />
        <Stack gap={1}>
          <Dialog.Title>Editor Preferences</Dialog.Title>
          <Dialog.Description>Apply to all files in this workspace.</Dialog.Description>
        </Stack>
        <Stack>
          <SwitchField label="Wrap long lines" checked={wrap} onCheckedChange={setWrap} />
          <SwitchField label="Show line numbers" checked={numbers} onCheckedChange={setNumbers} />
        </Stack>
        <Dialog.Close render={<Button variant="solid">Done</Button>} />
      </Dialog.Popup>
    </Dialog.Root>
  );
}
