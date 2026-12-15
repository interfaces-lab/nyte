import { PanelToggleIcon } from "@nyte-ai/ui/icon";
import { Toggle } from "@nyte-ai/ui/toggle";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { props } from "@stylexjs/stylex";
import type { ReactElement, ReactNode } from "react";
import { useWindowFocused } from "../lib/use-window-focused.ts";
import { TabStrip } from "./tab-strip.tsx";
import type { TabStripProps } from "./tab-strip.tsx";
import { titlebarStyles as styles } from "./titlebar.stylex.ts";

/**
 * The window's own controls, on the row the traffic lights sit on: the sidebar toggle, the switch
 * to Nyte Code after it, and the Needs You bell at the open sidebar's end or, with the sidebar
 * hidden, right after them. It lies over the window, so whichever row is first there starts past
 * it.
 */
export function WindowHead({
  sidebarOpen,
  sidebarWidth,
  mac,
  onToggleSidebar,
  codeSwitch,
  bell,
}: {
  readonly sidebarOpen: boolean;
  readonly sidebarWidth: number;
  readonly mac: boolean;
  readonly onToggleSidebar: () => void;
  readonly codeSwitch?: ReactNode;
  readonly bell?: ReactNode;
}): ReactElement {
  const focused = useWindowFocused();

  return (
    <div
      {...props(
        styles.head,
        sidebarOpen && [styles.headOpen, styles.sidebarWidth(sidebarWidth)],
        !focused && styles.windowInactive,
      )}
    >
      <span {...props(styles.control)}>
        <Tooltip>
          <TooltipTrigger
            render={
              <Toggle
                iconOnly
                indicator="glyph"
                aria-label={`${sidebarOpen ? "Hide" : "Show"} sidebar`}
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
      </span>
      {codeSwitch !== undefined && <span {...props(styles.control)}>{codeSwitch}</span>}
      {bell !== undefined && <span {...props(styles.control, styles.bell)}>{bell}</span>}
    </div>
  );
}

/** The window's tabs, in a row of their own above the cards. It shows once there are two. */
export function TabRow({
  sidebarOpen,
  ...strip
}: TabStripProps & { readonly sidebarOpen: boolean }): ReactElement {
  const focused = useWindowFocused();

  return (
    <header
      {...props(
        styles.tabRow,
        !sidebarOpen && styles.tabRowClear,
        !focused && styles.windowInactive,
      )}
    >
      <TabStrip {...strip} />
    </header>
  );
}
