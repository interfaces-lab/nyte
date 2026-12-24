// The two ⋯ menus. Both keep one fixed order, so an item never moves.
import { Button } from "@nyte-ai/ui/button";
import { PanelToggleIcon } from "@nyte-ai/ui/icon";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@nyte-ai/ui/menu";
import type { CSSProperties, ReactElement } from "react";

const noop = (): void => undefined;

export function BarMenu({
  edge,
  open,
}: {
  readonly edge: "above" | "below";
  readonly open: boolean;
}): ReactElement {
  return (
    <Menu open={open} modal={false}>
      <MenuTrigger
        render={<Button size="sm" iconOnly icon="more-horizontal" aria-label="More" />}
      />
      <MenuContent side={edge === "above" ? "bottom" : "top"} align="end" data-kit-menu={edge}>
        <MenuItem icon="customize" onClick={noop}>
          Customize
        </MenuItem>
        <MenuItem icon="settings" meta="⌘," onClick={noop}>
          Settings…
        </MenuItem>
        <MenuSeparator inset />
        <MenuItem icon="arrow-down" onClick={noop}>
          Check for Updates…
        </MenuItem>
        <MenuItem icon="github" onClick={noop}>
          sam
        </MenuItem>
        <MenuItem icon="bubble-heart" onClick={noop}>
          Give Feedback
        </MenuItem>
        <MenuSeparator inset />
        <MenuItem
          leading={
            <span
              style={{
                display: "inline-flex",
                transform: edge === "above" ? "scaleY(-1)" : undefined,
              }}
            >
              <PanelToggleIcon side="bottom" visible size="sm" />
            </span>
          }
          meta="⌘B"
          onClick={noop}
        >
          Hide Bar
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}

export function PaneMenu({
  split,
  open,
  place,
}: {
  readonly split: boolean;
  readonly open: boolean;
  readonly place: CSSProperties;
}): ReactElement {
  return (
    <Menu open={open} modal={false}>
      <MenuTrigger
        render={<Button size="sm" iconOnly icon="more-horizontal" aria-label="Pane options" />}
      />
      <MenuContent align="end" data-kit-menu="pane" style={place}>
        <MenuItem icon="split-right" meta="⌘D" onClick={noop}>
          Split Right
        </MenuItem>
        <MenuItem icon="split-down" meta="⇧⌘D" onClick={noop}>
          Split Down
        </MenuItem>
        <MenuSeparator inset />
        <MenuItem icon="new-window" onClick={noop}>
          Open in New Window
        </MenuItem>
        {split && (
          <MenuItem icon="expand" onClick={noop}>
            Maximize Pane
          </MenuItem>
        )}
      </MenuContent>
    </Menu>
  );
}
