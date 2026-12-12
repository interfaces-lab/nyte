import { PickerTrigger } from "@nyte-ai/ui/button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@nyte-ai/ui/menu";
import { useState } from "react";

const branches = ["main", "feat/design-tokens", "fix/sidebar-scroll"] as const;

export function Component() {
  const [branch, setBranch] = useState<(typeof branches)[number]>("main");

  return (
    <Menu>
      <MenuTrigger render={<PickerTrigger>{branch}</PickerTrigger>} />
      <MenuContent align="start">
        {branches.map((name) => (
          <MenuItem key={name} onClick={() => setBranch(name)}>
            {name}
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  );
}
