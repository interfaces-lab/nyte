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

export function SidebarHead({
  open,
  width,
  children,
}: {
  readonly open: boolean;
  readonly width: number;
  readonly children?: ReactNode;
}): ReactElement {
  return (
    <div {...props(styles.sidebarHead)}>
      <div
        inert={open ? undefined : true}
        {...props(styles.sidebarControls(width), !open && styles.sidebarControlsHidden)}
      >
        {Children.map(children, (child) => (
          <span {...props(styles.control)}>{child}</span>
        ))}
      </div>
    </div>
  );
}
