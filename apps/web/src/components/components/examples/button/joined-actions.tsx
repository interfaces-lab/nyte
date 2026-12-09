import { SplitButton } from "@nyte-ai/ui/button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@nyte-ai/ui/menu";

export function Component() {
  return (
    <SplitButton.Root>
      <SplitButton.Main variant="solid" tone="primary">
        Commit and Push
      </SplitButton.Main>
      <Menu>
        <MenuTrigger
          render={
            <SplitButton.MenuTrigger
              variant="solid"
              tone="primary"
              aria-label="More commit actions"
            />
          }
        />
        <MenuContent align="end">
          <MenuItem onClick={() => {}}>Commit</MenuItem>
          <MenuItem onClick={() => {}}>Push</MenuItem>
        </MenuContent>
      </Menu>
    </SplitButton.Root>
  );
}
