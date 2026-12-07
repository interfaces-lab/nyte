import { Button } from "@nyte-ai/ui/button";
import { Menu, MenuContent, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "@nyte-ai/ui/menu";
import { useState } from "react";

export function Component() {
  const [effort, setEffort] = useState("medium");

  return (
    <Menu>
      <MenuTrigger render={<Button variant="outline">Effort</Button>} />
      <MenuContent>
        <MenuRadioGroup value={effort} onValueChange={setEffort}>
          <MenuRadioItem layout="plain" value="low">
            Low
          </MenuRadioItem>
          <MenuRadioItem layout="plain" value="medium">
            Medium
          </MenuRadioItem>
          <MenuRadioItem layout="plain" value="high">
            High
          </MenuRadioItem>
        </MenuRadioGroup>
      </MenuContent>
    </Menu>
  );
}
