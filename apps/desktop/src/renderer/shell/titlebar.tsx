import { PanelToggleIcon } from "@nyte-ai/ui/icon";
import { Toggle } from "@nyte-ai/ui/toggle";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { props } from "@stylexjs/stylex";
import { Children } from "react";
import type { ReactElement, ReactNode } from "react";
import { useWindowFocused } from "../lib/use-window-focused.ts";
import { titlebarStyles as styles } from "./titlebar.stylex.ts";

/**
 * The sidebar toggle, on the row the traffic lights sit on. It and the lights are the only things
 * pinned to the window. They stay where they are while the sidebar opens and closes under them.
 * The toggle lies over the window, so whichever row is first there starts past it.
 *
 * `attention` marks the toggle while the sidebar is hidden, since the bell is hidden with it.
 */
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
  const focused = useWindowFocused();
  const marked = attention && !sidebarOpen;
  const action = `${sidebarOpen ? "Hide" : "Show"} sidebar`;

  return (
    <div {...props(styles.head, !focused && styles.windowInactive)}>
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
        {marked && <span aria-hidden {...props(styles.attention)} />}
      </span>
    </div>
  );
}

/**
 * The sidebar's first row, under the traffic lights and the toggle: a strip the window moves by,
 * with the sidebar's own controls (the switch to the app's other window, the Needs You bell, the
 * editor's sidebar views) at its end. They belong to the sidebar, so hiding it hides them.
 */
export function SidebarHead({
  open,
  width,
  children,
}: {
  readonly open: boolean;
  /** The open sidebar's width. The controls keep it while the sidebar closes over them. */
  readonly width: number;
  /** The sidebar's controls, each one kept clear of the window's drag region. */
  readonly children?: ReactNode;
}): ReactElement {
  const focused = useWindowFocused();

  return (
    <div {...props(styles.sidebarHead)}>
      <div
        inert={open ? undefined : true}
        {...props(
          styles.sidebarControls(width),
          !open && styles.sidebarControlsHidden,
          !focused && styles.windowInactive,
        )}
      >
        {Children.map(children, (child) => (
          <span {...props(styles.control)}>{child}</span>
        ))}
      </div>
    </div>
  );
}
