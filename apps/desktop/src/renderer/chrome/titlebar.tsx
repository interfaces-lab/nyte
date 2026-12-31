import { PanelToggleIcon } from "@nyte-ai/ui/icon";
import { intent } from "@nyte-ai/ui/surface-theme";
import { Toggle } from "@nyte-ai/ui/toggle";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { props } from "@stylexjs/stylex";
import { Children } from "react";
import type { ReactElement, ReactNode } from "react";
import { useWindowActive } from "../lib/window-active.ts";
import { titlebarStyles as styles } from "./titlebar.stylex.ts";

export function WindowHead({
  sidebarOpen,
  mac,
  onToggleSidebar,
  attention = false,
}: {
  readonly sidebarOpen: boolean;
  readonly mac: boolean;
  readonly onToggleSidebar: () => void;
  readonly attention?: boolean;
}): ReactElement {
  const active = useWindowActive();
  const marked = attention && !sidebarOpen;
  const action = `${sidebarOpen ? "Hide" : "Show"} sidebar`;

  return (
    <div {...props(styles.head, !active && styles.windowInactive)}>
      <span {...props(styles.control)}>
        <Tooltip>
          <TooltipTrigger
            render={
              <Toggle
                iconOnly
                indicator="glyph"
                aria-label={marked ? `${action}, a chat needs you` : action}
                aria-keyshortcuts={mac ? "Meta+B" : "Control+B"}
                pressed={sidebarOpen}
                onPressedChange={onToggleSidebar}
              >
                <PanelToggleIcon side="left" visible={sidebarOpen} />
              </Toggle>
            }
          />
          <TooltipContent shortcut={[mac ? "⌘" : "Ctrl", "B"]}>
            {sidebarOpen ? "Hide Sidebar" : "Show Sidebar"}
          </TooltipContent>
        </Tooltip>
        {marked && <span aria-hidden {...props(intent.primary, styles.attention)} />}
      </span>
    </div>
  );
}

export interface SidebarHeadActions {
  readonly expanded: readonly ReactElement[];
  readonly compact: ReactNode;
}

const TOGGLE_END_PX = 93 + 28;
const HEAD_CLEARANCE_PX = 10;
const HEAD_END_PX = 10;
const ACTION_PX = 28;
const ACTION_GAP_PX = 4;

/** The sidebar's title row: its own controls at the start, and at the end the expanded actions when they keep 10px clear of the sidebar toggle, else the compact one. */
export function SidebarHead({
  open,
  width,
  end,
  children,
}: {
  readonly open: boolean;
  readonly width: number;
  readonly end?: SidebarHeadActions;
  readonly children?: ReactNode;
}): ReactElement {
  const count = end?.expanded.length ?? 0;
  const expandedFits =
    width >=
    TOGGLE_END_PX +
      HEAD_CLEARANCE_PX +
      count * ACTION_PX +
      (count - 1) * ACTION_GAP_PX +
      HEAD_END_PX;

  return (
    <div {...props(styles.sidebarHead)}>
      <div
        inert={open ? undefined : true}
        {...props(styles.sidebarControls(width), !open && styles.sidebarControlsHidden)}
      >
        {Children.map(children, (child) => (
          <span {...props(styles.control)}>{child}</span>
        ))}
        {end !== undefined && (
          <span {...props(styles.control, styles.controlEnd)}>
            {expandedFits ? end.expanded : end.compact}
          </span>
        )}
      </div>
    </div>
  );
}
