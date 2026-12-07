import { Button } from "@nyte-ai/ui/button";
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
} from "@nyte-ai/ui/menu";

export function Component() {
  return (
    <Menu>
      <MenuTrigger render={<Button variant="outline">Actions</Button>} />
      <MenuContent>
        <MenuGroup>
          <MenuGroupLabel inset>Session</MenuGroupLabel>
          <MenuItem icon="pin" onClick={() => {}}>
            Pin
          </MenuItem>
          <MenuItem onClick={() => {}}>Rename</MenuItem>
          <MenuItem onClick={() => {}}>Duplicate</MenuItem>
        </MenuGroup>
        <MenuSeparator />
        <MenuGroup>
          <MenuItem variant="danger" onClick={() => {}}>
            Delete
          </MenuItem>
        </MenuGroup>
      </MenuContent>
    </Menu>
  );
}
