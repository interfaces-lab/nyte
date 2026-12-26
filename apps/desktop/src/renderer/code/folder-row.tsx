import { Button } from "@nyte-ai/ui/button";
import { Icon } from "@nyte-ai/ui/icon";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@nyte-ai/ui/menu";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { truncate } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";

/** The row at the top of the sidebar: the folder with its menu, and what makes files in it. */
export function FolderRow({
  name,
  canOpen,
  creates,
  onCommand,
}: {
  readonly name: string;
  readonly canOpen: boolean;
  readonly creates: boolean;
  readonly onCommand: (command: string) => void;
}): ReactElement {
  return (
    <div {...props(styles.row)}>
      <Menu>
        <MenuTrigger
          render={
            <Button size="sm" variant="ghost" xstyle={styles.menu}>
              <span {...props(styles.name, truncate)}>{name}</span>
              <Icon name="chevron-down" size="xs" />
            </Button>
          }
        />
        <MenuContent align="start">
          {canOpen && (
            <MenuItem icon="folder-open" meta="⌘O" onClick={() => onCommand("open-folder")}>
              Open Folder…
            </MenuItem>
          )}
          <MenuItem icon="command" meta="⌘K" onClick={() => onCommand("command-menu")}>
            Command Menu…
          </MenuItem>
          <MenuItem icon="settings" meta="⌘," onClick={() => onCommand("settings")}>
            Settings…
          </MenuItem>
        </MenuContent>
      </Menu>
      {creates && (
        <div {...props(styles.actions)}>
          <Button
            size="sm"
            variant="ghost"
            iconOnly
            icon="file-add"
            aria-label="New File"
            onClick={() => onCommand("new-file")}
          />
          <Button
            size="sm"
            variant="ghost"
            iconOnly
            icon="folder-add"
            aria-label="New Folder"
            onClick={() => onCommand("new-folder")}
          />
        </div>
      )}
    </div>
  );
}

const styles = create({
  row: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.s1_5,
    paddingBlock: space.s1,
    paddingInlineStart: space.s1,
    paddingInlineEnd: space.s2,
    flexShrink: 0,
  },
  menu: {
    minWidth: 0,
  },
  actions: {
    display: "flex",
    alignItems: "center",
    gap: space.px,
    flexShrink: 0,
  },
  name: {
    color: role.contentPrimary,
    fontSize: type.fontBase,
    lineHeight: type.leadingBase,
    fontWeight: type.weightSemibold,
    minWidth: 0,
  },
});
