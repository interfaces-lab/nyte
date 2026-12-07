import { Button } from "@nyte-ai/ui/button";
import {
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuSeparator,
  MenuSwitchItem,
  MenuTrigger,
} from "@nyte-ai/ui/menu";
import { useState } from "react";

export function Component() {
  const [sidebar, setSidebar] = useState(true);
  const [explorer, setExplorer] = useState(false);
  const [pinned, setPinned] = useState(true);

  return (
    <Menu>
      <MenuTrigger render={<Button variant="outline">View</Button>} />
      <MenuContent>
        <MenuCheckboxItem
          icon="panel-left"
          checked={sidebar}
          closeOnClick={false}
          onCheckedChange={setSidebar}
        >
          Sidebar
        </MenuCheckboxItem>
        <MenuCheckboxItem
          icon="folder"
          checked={explorer}
          closeOnClick={false}
          onCheckedChange={setExplorer}
        >
          Explorer
        </MenuCheckboxItem>
        <MenuSeparator />
        <MenuSwitchItem
          icon="pin"
          checked={pinned}
          closeOnClick={false}
          onCheckedChange={setPinned}
        >
          Keep pinned
        </MenuSwitchItem>
      </MenuContent>
    </Menu>
  );
}
