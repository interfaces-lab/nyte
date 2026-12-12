import { Button } from "@nyte-ai/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@nyte-ai/ui/context-menu";
import { Icon } from "@nyte-ai/ui/icon";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { truncate } from "@nyte-ai/ui/styles/text.stylex";
import { Tabs } from "@nyte-ai/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { TaskMark, taskLabel } from "../shared/task-mark.tsx";
import type { TabItemView } from "./tab-state.ts";
import { tabStripStyles as styles } from "./tab-strip.stylex.ts";

export interface TabStripProps {
  readonly tabs: readonly TabItemView[];
  readonly activeTabId: string;
  readonly mac: boolean;
  readonly onActivate: (tabId: string) => void;
  readonly onClose: (tabId: string) => void;
  readonly onKeep: (tabId: string) => void;
  readonly onNewTab: () => void;
  readonly onCloseOthers: (tabId: string) => void;
  readonly onCloseToRight: (tabId: string) => void;
}

function tabAriaLabel(tab: TabItemView): string {
  const parts = [tab.title];
  if (tab.mark !== undefined && tab.mark.state !== "done") {
    parts.push(taskLabel(tab.mark.state).toLowerCase());
  }
  if (tab.mark?.unread === true) parts.push("unread");
  if (tab.preview) parts.push("preview");
  return parts.join(", ");
}

export function TabStrip({
  tabs,
  activeTabId,
  mac,
  onActivate,
  onClose,
  onKeep,
  onNewTab,
  onCloseOthers,
  onCloseToRight,
}: TabStripProps): ReactElement {
  const closable = tabs.length > 1;
  const shortcut = (key: string): string => (mac ? `⌘${key}` : `Ctrl+${key}`);

  return (
    <Tabs.Root value={activeTabId} xstyle={styles.strip} onValueChange={onActivate}>
      <Tabs.List aria-label="Tabs" xstyle={styles.list}>
        <div role="presentation" {...props(styles.scroller)}>
          {tabs.map((tab, index) => {
            const active = tab.id === activeTabId;
            const mark = tab.mark;
            const unread = mark?.unread === true;
            const showMark = mark !== undefined && (mark.state !== "done" || unread);
            const rightClosable = index < tabs.length - 1;

            return (
              <div key={tab.id} {...props(styles.slot)}>
                <ContextMenu>
                  <ContextMenuTrigger
                    render={
                      <div
                        role="presentation"
                        {...props(
                          styles.tab,
                          closable && styles.tabClosable,
                          active && styles.tabActive,
                          active && hairline.ring,
                        )}
                        onMouseDown={(event) => {
                          if (event.button === 1) event.preventDefault();
                        }}
                        onDoubleClick={() => onKeep(tab.id)}
                        onAuxClick={(event) => {
                          if (event.button === 1) onClose(tab.id);
                        }}
                      />
                    }
                  >
                    <Tabs.Tab
                      variant="bare"
                      value={tab.id}
                      aria-label={tabAriaLabel(tab)}
                      xstyle={[styles.tabButton, !closable && styles.tabButtonUnclosable]}
                    >
                      <span aria-hidden {...props(styles.glyph)}>
                        {showMark ? (
                          <TaskMark state={mark.state} unread={unread} />
                        ) : (
                          <Icon name="new-chat" size="sm" />
                        )}
                      </span>
                      <span
                        {...props(
                          truncate,
                          styles.label,
                          unread && styles.labelUnread,
                          tab.preview && styles.labelPreview,
                        )}
                      >
                        {tab.title}
                      </span>
                    </Tabs.Tab>
                    {closable && (
                      <span {...props(styles.close, active && styles.closeVisible)}>
                        <Button
                          size="xs"
                          iconOnly
                          icon="close"
                          aria-label="Close tab"
                          tabIndex={-1}
                          onClick={() => onClose(tab.id)}
                        />
                      </span>
                    )}
                  </ContextMenuTrigger>
                  <ContextMenuContent aria-label={`${tab.title} tab actions`}>
                    {tab.preview && (
                      <ContextMenuItem icon="pin" onClick={() => onKeep(tab.id)}>
                        Keep Open
                      </ContextMenuItem>
                    )}
                    <ContextMenuItem icon="plus" meta={shortcut("T")} onClick={onNewTab}>
                      New Tab
                    </ContextMenuItem>
                    <ContextMenuSeparator />
                    <ContextMenuItem
                      icon="close"
                      meta={shortcut("W")}
                      onClick={() => onClose(tab.id)}
                    >
                      Close Tab
                    </ContextMenuItem>
                    <ContextMenuItem
                      icon="circle-x"
                      disabled={!closable}
                      onClick={() => onCloseOthers(tab.id)}
                    >
                      Close Other Tabs
                    </ContextMenuItem>
                    <ContextMenuItem
                      icon="arrow-right"
                      disabled={!rightClosable}
                      onClick={() => onCloseToRight(tab.id)}
                    >
                      Close Tabs to the Right
                    </ContextMenuItem>
                  </ContextMenuContent>
                </ContextMenu>
              </div>
            );
          })}
        </div>
      </Tabs.List>
      <span {...props(styles.control)}>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                iconOnly
                icon="plus"
                aria-label="New chat tab"
                title={undefined}
                onClick={onNewTab}
              />
            }
          />
          <TooltipContent shortcut={[mac ? "⌘" : "Ctrl", "T"]}>New Chat Tab</TooltipContent>
        </Tooltip>
      </span>
    </Tabs.Root>
  );
}
