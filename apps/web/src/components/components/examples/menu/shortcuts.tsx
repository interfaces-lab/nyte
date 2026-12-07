import { Button } from "@nyte-ai/ui/button";
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
} from "@nyte-ai/ui/menu";

export function Component() {
  return (
    <Menu>
      <MenuTrigger render={<Button variant="outline">Edit</Button>} />
      <MenuContent>
        <MenuGroup>
          <MenuItem layout="plain" meta="⌘Z" onClick={() => {}}>
            Undo
          </MenuItem>
          <MenuItem layout="plain" meta="⇧⌘Z" onClick={() => {}}>
            Redo
          </MenuItem>
        </MenuGroup>
        <MenuSeparator />
        <MenuGroup>
          <MenuItem layout="plain" meta="⌘X" onClick={() => {}}>
            Cut
          </MenuItem>
          <MenuItem layout="plain" meta="⌘C" onClick={() => {}}>
            Copy
          </MenuItem>
          <MenuItem layout="plain" meta="⌘V" onClick={() => {}}>
            Paste
          </MenuItem>
        </MenuGroup>
      </MenuContent>
    </Menu>
  );
}
