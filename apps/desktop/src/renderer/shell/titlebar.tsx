import type { IdChat } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { PanelToggleIcon } from "@nyte-ai/ui/icon";
import { Toggle } from "@nyte-ai/ui/toggle";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { props } from "@stylexjs/stylex";
import { useSyncExternalStore } from "react";
import type { ReactElement } from "react";
import { NeedsYouBell } from "./needs-you-bell.tsx";
import { TabStrip } from "./tab-strip.tsx";
import type { TabStripProps } from "./tab-strip.tsx";
import { titlebarStyles as styles } from "./titlebar.stylex.ts";

export interface TitlebarProps {
  readonly sidebarOpen: boolean;
  readonly sidebarWidth: number;
  readonly onToggleSidebar: () => void;
  readonly mac: boolean;
  readonly tabStrip: Omit<TabStripProps, "mac">;
  readonly blockedCount?: number;
  readonly blockedUrgent?: boolean;
  readonly onBellClick?: () => void;
  /** The chat that started the open one; the titlebar offers a way back to it. */
  readonly parentChatId?: IdChat;
  readonly onOpenParent?: (parent: IdChat) => void;
}

function ParentLink({
  parent,
  onOpen,
}: {
  readonly parent: IdChat;
  readonly onOpen: (parent: IdChat) => void;
}): ReactElement {
  return (
    <Button
      iconOnly
      icon="arrow-left"
      aria-label="Back to parent chat"
      onClick={() => onOpen(parent)}
    />
  );
}

function readWindowFocused(): boolean {
  return document.hasFocus();
}

function watchWindowFocus(listener: () => void): () => void {
  window.addEventListener("focus", listener);
  window.addEventListener("blur", listener);
  return () => {
    window.removeEventListener("focus", listener);
    window.removeEventListener("blur", listener);
  };
}

export function Titlebar({
  sidebarOpen,
  sidebarWidth,
  onToggleSidebar,
  mac,
  tabStrip,
  blockedCount = 0,
  blockedUrgent = false,
  onBellClick,
  parentChatId,
  onOpenParent,
}: TitlebarProps): ReactElement {
  const focused = useSyncExternalStore(watchWindowFocus, readWindowFocused, () => true);
  const toggleLabel = `${sidebarOpen ? "Hide" : "Show"} sidebar`;

  return (
    <header {...props(styles.bar, !focused && styles.windowInactive)}>
      <span
        {...props(
          styles.sidebarSlot,
          sidebarOpen ? styles.sidebarSlotWidth(sidebarWidth) : styles.sidebarSlotHidden,
        )}
      >
        <span {...props(styles.actionTrack)}>
          <Tooltip>
            <TooltipTrigger
              render={
                <Toggle
                  iconOnly
                  indicator="glyph"
                  aria-label={toggleLabel}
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
      </span>
      <div {...props(styles.contentArea)}>
        {parentChatId !== undefined && onOpenParent !== undefined && (
          <span {...props(styles.control)}>
            <ParentLink parent={parentChatId} onOpen={onOpenParent} />
          </span>
        )}
        <span {...props(styles.center)}>
          <TabStrip {...tabStrip} mac={mac} />
        </span>
        <span {...props(styles.trailing)}>
          <span {...props(styles.control)}>
            <NeedsYouBell count={blockedCount} urgent={blockedUrgent} onClick={onBellClick} />
          </span>
        </span>
      </div>
    </header>
  );
}
