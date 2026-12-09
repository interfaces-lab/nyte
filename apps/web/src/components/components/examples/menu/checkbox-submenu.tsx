import { Button } from "@nyte-ai/ui/button";
import {
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuGroup,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
  MenuTrigger,
} from "@nyte-ai/ui/menu";
import { useState } from "react";

const STATUSES = ["Working", "Unread", "Draft", "Needs attention"];

export function Component() {
  const [selected, setSelected] = useState<string[]>(["Working", "Unread"]);
  const [pinnedOnly, setPinnedOnly] = useState(false);

  const toggle = (status: string) => {
    setSelected((current) =>
      current.includes(status) ? current.filter((value) => value !== status) : [...current, status],
    );
  };

  return (
    <Menu>
      <MenuTrigger render={<Button variant="outline">Filter</Button>} />
      <MenuContent>
        <MenuGroup>
          <MenuSub>
            <MenuSubTrigger
              icon="filters"
              value={selected.length > 0 ? String(selected.length) : undefined}
            >
              Status
            </MenuSubTrigger>
            <MenuSubContent>
              <MenuGroup>
                {STATUSES.map((status) => (
                  <MenuCheckboxItem
                    key={status}
                    layout="plain"
                    checked={selected.includes(status)}
                    closeOnClick={false}
                    onCheckedChange={() => toggle(status)}
                  >
                    {status}
                  </MenuCheckboxItem>
                ))}
              </MenuGroup>
            </MenuSubContent>
          </MenuSub>
          <MenuCheckboxItem
            icon="pin"
            checked={pinnedOnly}
            closeOnClick={false}
            onCheckedChange={setPinnedOnly}
          >
            Pinned Only
          </MenuCheckboxItem>
        </MenuGroup>
      </MenuContent>
    </Menu>
  );
}
