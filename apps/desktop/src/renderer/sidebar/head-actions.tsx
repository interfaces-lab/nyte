import { Button } from "@nyte-ai/ui/button";
import { Menu, MenuCheckboxItem, MenuContent, MenuItem, MenuTrigger } from "@nyte-ai/ui/menu";
import { intent } from "@nyte-ai/ui/surface-theme";
import { Toggle } from "@nyte-ai/ui/toggle";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { titlebarStyles as styles } from "../chrome/titlebar.stylex.ts";
import type { SidebarHeadActions } from "../chrome/titlebar.tsx";
import { WindowSwitch } from "../chrome/window-switch.tsx";
import { usePersisted } from "../lib/persisted.ts";
import { preferences } from "./sidebar-view.ts";

/** The sidebar head's buttons: the status view, and the switch to Nyte Code when this app has one. Too narrow, they fold into one menu. */
export function sidebarHeadActions({
  needing,
  mac,
  onSwitchToCode,
}: {
  readonly needing: number;
  readonly mac: boolean;
  readonly onSwitchToCode: (() => void) | undefined;
}): SidebarHeadActions {
  return {
    expanded: [
      <StatusToggle key="status" needing={needing} />,
      ...(onSwitchToCode === undefined
        ? []
        : [<WindowSwitch key="switch" here="nyte" mac={mac} onSwitch={onSwitchToCode} />]),
    ],
    compact: <HeadMenu needing={needing} onSwitchToCode={onSwitchToCode} />,
  };
}

function needingLabel(label: string, needing: number): string {
  if (needing === 0) return label;

  return `${label}, ${String(needing)} ${needing === 1 ? "chat needs" : "chats need"} you`;
}

function NeedingMark({
  needing,
  children,
}: {
  readonly needing: number;
  readonly children: ReactElement;
}): ReactElement {
  return (
    <span {...props(styles.control)}>
      {children}
      {needing > 0 && <span aria-hidden {...props(intent.primary, styles.attention)} />}
    </span>
  );
}

function StatusToggle({ needing }: { readonly needing: number }): ReactElement {
  const byStatus = usePersisted(preferences.byStatus);
  const marked = byStatus ? 0 : needing;

  return (
    <NeedingMark needing={marked}>
      <Tooltip>
        <TooltipTrigger
          render={
            <Toggle
              iconOnly
              icon="eye"
              aria-label={needingLabel("Show by status", marked)}
              pressed={byStatus}
              onPressedChange={preferences.byStatus.set}
            />
          }
        />
        <TooltipContent>{byStatus ? "Show by Project" : "Show by Status"}</TooltipContent>
      </Tooltip>
    </NeedingMark>
  );
}

function HeadMenu({
  needing,
  onSwitchToCode,
}: {
  readonly needing: number;
  readonly onSwitchToCode: (() => void) | undefined;
}): ReactElement {
  const byStatus = usePersisted(preferences.byStatus);
  const marked = byStatus ? 0 : needing;

  return (
    <NeedingMark needing={marked}>
      <Menu>
        <MenuTrigger
          render={
            <Button
              iconOnly
              icon="more-horizontal"
              aria-label={needingLabel("Sidebar view options", marked)}
            />
          }
        />
        <MenuContent align="end" aria-label="Sidebar view options">
          <MenuCheckboxItem
            icon="eye"
            checked={byStatus}
            closeOnClick={false}
            onCheckedChange={preferences.byStatus.set}
          >
            Status
          </MenuCheckboxItem>
          {onSwitchToCode !== undefined && (
            <MenuItem icon="code-brackets" onClick={onSwitchToCode}>
              Switch to Nyte Code
            </MenuItem>
          )}
        </MenuContent>
      </Menu>
    </NeedingMark>
  );
}
