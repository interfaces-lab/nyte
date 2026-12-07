import { Button } from "@nyte-ai/ui/button";
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
  MenuTrigger,
} from "@nyte-ai/ui/menu";
import { useState } from "react";

const PROJECTS = ["Nyte", "Design", "Website"];

export function Component() {
  const [project, setProject] = useState("Nyte");

  return (
    <Menu>
      <MenuTrigger render={<Button variant="outline">Session</Button>} />
      <MenuContent>
        <MenuGroup>
          <MenuItem icon="pencil" onClick={() => {}}>
            Rename
          </MenuItem>
          <MenuItem icon="copy" onClick={() => {}}>
            Duplicate
          </MenuItem>
        </MenuGroup>
        <MenuSeparator />
        <MenuGroup>
          <MenuSub>
            <MenuSubTrigger icon="folder" value={project}>
              Move to
            </MenuSubTrigger>
            <MenuSubContent>
              <MenuRadioGroup value={project} onValueChange={setProject}>
                {PROJECTS.map((name) => (
                  <MenuRadioItem key={name} layout="plain" value={name}>
                    {name}
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
            </MenuSubContent>
          </MenuSub>
        </MenuGroup>
        <MenuSeparator />
        <MenuGroup>
          <MenuItem icon="trash" variant="danger" onClick={() => {}}>
            Delete
          </MenuItem>
        </MenuGroup>
      </MenuContent>
    </Menu>
  );
}
