import { Button } from "@nyte-ai/ui/button";
import type { IdChat } from "@nyte-ai/sdk/server";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@nyte-ai/ui/context-menu";
import { Icon } from "@nyte-ai/ui/icon";
import { Input } from "@nyte-ai/ui/input";
import { truncate } from "@nyte-ai/ui/styles/text.stylex";
import { Tabs } from "@nyte-ai/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { props } from "@stylexjs/stylex";
import { useRef, useState } from "react";
import type { ComponentProps, MouseEvent, ReactElement } from "react";
import { useStripOrder } from "../layout/strip-order.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { TaskMark } from "../shared/task-mark.tsx";
import { normalizeChatTitle } from "../sidebar/sidebar.tsx";
import { taskLabel } from "@nyte-ai/sdk/view";
import { tabMenu } from "./tab-state.ts";
import type { TabItemView, TabMenu } from "./tab-state.ts";
import { tabStripStyles as styles } from "./tab-strip.stylex.ts";

export interface TabStripProps {
  readonly tabs: readonly TabItemView[];
  readonly activeTabId: string;
  readonly mac: boolean;
  readonly onActivate: (tabId: string) => void;
  readonly onClose: (tabId: string) => void;
  readonly onCloseOthers: (tabId: string) => void;
  readonly onCloseRight: (tabId: string) => void;
  readonly onMoveTab: (tabId: string, index: number) => void;
  readonly onKeep: (tabId: string) => void;
  readonly onNewTab: () => void;
  readonly onPinChat: (chatId: IdChat, pinned: boolean) => void;
  readonly onRenameChat: (chatId: IdChat, title: string) => void;
  readonly onForkChat: (chatId: IdChat) => void;
}

function copy(text: string): void {
  void getShellBridge().writeClipboardText(text);
}

/** The items of a chat's menu, on its tab in the strip or on its pane's title. */
export function TabMenuItems({
  title,
  menu,
  mac,
  onKeep,
  onClose,
  onCloseOthers,
  onCloseRight,
  onPinChat,
  onRename,
  onForkChat,
}: {
  /** The chat's title, which Copy offers. */
  readonly title: string;
  readonly menu: TabMenu;
  readonly mac: boolean;
  readonly onKeep: () => void;
  readonly onClose: () => void;
  readonly onCloseOthers: () => void;
  readonly onCloseRight: () => void;
  readonly onPinChat: (chatId: IdChat, pinned: boolean) => void;
  readonly onRename: () => void;
  readonly onForkChat: (chatId: IdChat) => void;
}): ReactElement {
  const { chat } = menu;

  return (
    <>
      {menu.keepOpen && (
        <ContextMenuItem icon="pin" onClick={onKeep}>
          Keep Open
        </ContextMenuItem>
      )}
      {menu.keepOpen && chat !== undefined && <ContextMenuSeparator />}
      {chat !== undefined && (
        <>
          <ContextMenuItem
            icon={chat.pinned ? "unpin" : "pin"}
            disabled={!chat.pinnable}
            title={chat.pinnable ? undefined : "Subagent chats can't be pinned"}
            onClick={() => onPinChat(chat.id, !chat.pinned)}
          >
            {chat.pinned ? "Unpin Chat" : "Pin Chat"}
          </ContextMenuItem>
          <ContextMenuItem icon="pencil" onClick={onRename}>
            Rename Chat…
          </ContextMenuItem>
          {chat.forkable && (
            <ContextMenuItem icon="fork" onClick={() => onForkChat(chat.id)}>
              Fork Chat
            </ContextMenuItem>
          )}
          <ContextMenuSub>
            <ContextMenuSubTrigger icon="copy">Copy</ContextMenuSubTrigger>
            <ContextMenuSubContent>
              <ContextMenuItem layout="plain" onClick={() => copy(title)}>
                Title
              </ContextMenuItem>
              {chat.folder !== undefined && (
                <ContextMenuItem layout="plain" onClick={() => copy(chat.folder ?? "")}>
                  Folder Path
                </ContextMenuItem>
              )}
              <ContextMenuItem layout="plain" onClick={() => copy(chat.id)}>
                Chat ID
              </ContextMenuItem>
            </ContextMenuSubContent>
          </ContextMenuSub>
        </>
      )}
      {menu.closable && (
        <>
          {(menu.keepOpen || chat !== undefined) && <ContextMenuSeparator />}
          <ContextMenuItem icon="close" meta={mac ? "⌘W" : "Ctrl+W"} onClick={onClose}>
            Close Tab
          </ContextMenuItem>
          {menu.closeOthers && (
            <ContextMenuItem layout="plain" onClick={onCloseOthers}>
              Close Other Tabs
            </ContextMenuItem>
          )}
          {menu.closeRight && (
            <ContextMenuItem layout="plain" onClick={onCloseRight}>
              Close Tabs to the Right
            </ContextMenuItem>
          )}
        </>
      )}
    </>
  );
}

/**
 * The field a chat's title turns into while it is renamed: Enter or leaving it keeps the new
 * title, Escape the old one.
 */
export function RenameTitle({
  title,
  xstyle,
  onRename,
  onDone,
}: {
  readonly title: string;
  readonly xstyle?: ComponentProps<typeof Input>["xstyle"];
  readonly onRename: (title: string) => void;
  readonly onDone: () => void;
}): ReactElement {
  const [draft, setDraft] = useState(title);
  const settled = useRef(false);

  const settle = (keep: boolean): void => {
    if (settled.current) return;
    settled.current = true;
    const next = normalizeChatTitle(draft);

    onDone();
    if (keep && next.length > 0 && next !== title) onRename(next);
  };

  return (
    <Input
      aria-label={`Rename ${title}`}
      autoFocus
      focusRing={false}
      size="sm"
      xstyle={xstyle}
      value={draft}
      onFocus={(event) => event.currentTarget.select()}
      onValueChange={setDraft}
      onBlur={() => settle(true)}
      onKeyDown={(event) => {
        if (event.key === "Enter") settle(true);
        if (event.key === "Escape") settle(false);
      }}
    />
  );
}

/** Opens a New Chat in a tab of its own, as ⌘T does. */
export function NewTabButton({
  mac,
  onNewTab,
}: {
  readonly mac: boolean;
  readonly onNewTab: () => void;
}): ReactElement {
  return (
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
  );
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

/**
 * The window's tabs, a pill each: click to show, drag to reorder, and a menu for the tab's chat and
 * for closing. The window shows the strip once it has two tabs; a tab that holds a split carries
 * the split icon.
 */
export function TabStrip({
  tabs,
  activeTabId,
  mac,
  onActivate,
  onClose,
  onCloseOthers,
  onCloseRight,
  onMoveTab,
  onKeep,
  onNewTab,
  onPinChat,
  onRenameChat,
  onForkChat,
}: TabStripProps): ReactElement {
  const closable = tabs.length > 1;
  const order = useStripOrder({ ids: tabs.map((tab) => tab.id), onMove: onMoveTab });
  const [renaming, setRenaming] = useState<string>();

  return (
    <Tabs.Root value={activeTabId} xstyle={styles.strip} onValueChange={onActivate}>
      <Tabs.List aria-label="Tabs" xstyle={styles.list}>
        <div role="presentation" {...props(styles.scroller)}>
          {tabs.map((tab) => {
            const active = tab.id === activeTabId;
            const mark = tab.mark;
            const unread = mark?.unread === true;
            const showMark = mark !== undefined && (mark.state !== "done" || unread);
            const menu = tabMenu(tab, tabs);

            if (renaming === tab.id) {
              return (
                <div key={tab.id} {...props(styles.slot)}>
                  <RenameTitle
                    title={tab.title}
                    xstyle={styles.rename}
                    onRename={(title) => {
                      if (tab.chatId !== undefined) onRenameChat(tab.chatId, title);
                    }}
                    onDone={() => setRenaming(undefined)}
                  />
                </div>
              );
            }

            const box = {
              role: "presentation",
              ...props(
                styles.tab,
                closable && styles.tabClosable,
                active && styles.tabActive,
                order.dragging !== undefined && styles.tabSorting,
                order.dragging === tab.id && styles.tabDragging,
              ),
              ...order.tabProps(tab.id),
              onMouseDown: (event: MouseEvent) => {
                if (event.button === 1) event.preventDefault();
              },
              onDoubleClick: () => onKeep(tab.id),
              onAuxClick: (event: MouseEvent) => {
                if (event.button === 1) onClose(tab.id);
              },
            };

            const content = (
              <>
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
                      <Icon name={tab.icon} size="sm" />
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
              </>
            );

            return (
              <div key={tab.id} {...props(styles.slot)}>
                {!menu.keepOpen && menu.chat === undefined && !menu.closable ? (
                  <div {...box}>{content}</div>
                ) : (
                  <ContextMenu>
                    <ContextMenuTrigger render={<div {...box} />}>{content}</ContextMenuTrigger>
                    <ContextMenuContent aria-label={`${tab.title} tab actions`}>
                      <TabMenuItems
                        title={tab.title}
                        menu={menu}
                        mac={mac}
                        onKeep={() => onKeep(tab.id)}
                        onClose={() => onClose(tab.id)}
                        onCloseOthers={() => onCloseOthers(tab.id)}
                        onCloseRight={() => onCloseRight(tab.id)}
                        onPinChat={onPinChat}
                        onRename={() => setRenaming(tab.id)}
                        onForkChat={onForkChat}
                      />
                    </ContextMenuContent>
                  </ContextMenu>
                )}
              </div>
            );
          })}
        </div>
      </Tabs.List>
      <span {...props(styles.control)}>
        <NewTabButton mac={mac} onNewTab={onNewTab} />
      </span>
    </Tabs.Root>
  );
}
