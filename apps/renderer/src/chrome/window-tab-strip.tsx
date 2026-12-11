import { props } from "@stylexjs/stylex";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { ReactElement, RefObject } from "react";
import type { ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@nyte-ai/ui/context-menu";
import { Icon } from "@nyte-ai/ui/icon";
import { Input } from "@nyte-ai/ui/input";
import { Kbd } from "@nyte-ai/ui/kbd";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { truncate } from "@nyte-ai/ui/styles/text.stylex";
import { Tabs } from "@nyte-ai/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { ChatCardGroup, ChatCardTrigger } from "../components/chat-card.tsx";
import { ChatMenuItems } from "../components/chat-menu.tsx";
import { TaskMark } from "../components/task-mark.tsx";
import { chatDisplayTitle } from "../feeds/types.ts";
import { nextHeld, RELEASED } from "./held-keys.ts";
import type { HeldKeys } from "./held-keys.ts";
import {
  MOVE_SHORTCUTS,
  readMoveStep,
  SortableItem,
  SortableList,
} from "./sortable-strip.tsx";
import { tabName } from "./tab-items.ts";
import type { WindowTabItem } from "./tab-items.ts";
import { stripStyles } from "./window-tab-strip.stylex.ts";

export interface WindowTabChatActions {
  readonly rename: (chatId: IdChat, name: string) => void;
  readonly pin?: (chat: ChatsRow) => void;
  readonly markRead: (chatId: IdChat) => void;
  readonly archive: (chat: ChatsRow) => void;
  readonly remove: (chatId: IdChat) => void;
}

export interface WindowTabStripProps {
  readonly tabs: readonly WindowTabItem[];
  readonly activeTabId: string;
  readonly mac: boolean;
  readonly pinnedChatIds?: ReadonlySet<IdChat>;
  readonly onActivate: (tabId: string) => void;
  readonly onClose: (tabId: string) => void;
  readonly onKeep: (tabId: string) => void;
  readonly onOpenParent?: (parent: IdChat) => void;
  readonly onNewTab: () => void;
  readonly onReorder: (tabIds: readonly string[], tabId: string) => void;
  readonly onCloseOthers: (tabId: string) => void;
  readonly onCloseToRight: (tabId: string) => void;
  readonly chat?: WindowTabChatActions;
}

interface TabRename {
  readonly chatId: IdChat;
  readonly from: string;
  readonly name: string;
}

function useHeldKeys(): HeldKeys {
  const [held, setHeld] = useState<HeldKeys>(RELEASED);

  useMountEffect(() => {
    const read = (event: KeyboardEvent): void => setHeld((current) => nextHeld(current, event));
    const clear = (): void => setHeld((current) => nextHeld(current, undefined));

    window.addEventListener("keydown", read);
    window.addEventListener("keyup", read);
    window.addEventListener("blur", clear);

    return () => {
      window.removeEventListener("keydown", read);
      window.removeEventListener("keyup", read);
      window.removeEventListener("blur", clear);
    };
  });

  return held;
}

function TabView({
  tab,
  position,
  active,
  closable,
  rightClosable,
  held,
  strip,
  closeAndFocusSelected,
}: {
  readonly tab: WindowTabItem;
  readonly position: number;
  readonly active: boolean;
  readonly closable: boolean;
  readonly rightClosable: boolean;
  readonly held: HeldKeys;
  readonly strip: WindowTabStripProps;
  readonly closeAndFocusSelected: (tabId: string) => void;
}): ReactElement {
  const mark = tab.mark;
  const unread = mark?.unread === true;
  const marked = mark !== undefined && (mark.state !== "done" || unread);
  const digit = position < 9 ? String(position + 1) : undefined;
  const shortcut = (key: string): string => (strip.mac ? `⌘${key}` : `Ctrl+${key}`);
  const modifierHeld = strip.mac ? held.meta : held.ctrl;
  const parent = tab.parent;
  const chatRow = tab.chatRow;
  const [rename, setRename] = useState<TabRename | undefined>();
  const [menuOpen, setMenuOpen] = useState(false);
  const returnFocus = useRef<HTMLButtonElement>(null);

  const commitRename = (): void => {
    if (rename === undefined) return;
    const name = rename.name.replaceAll(/\s+/gu, " ").trim();
    setRename(undefined);

    if (name !== "" && name !== rename.from) strip.chat?.rename(rename.chatId, name);
  };

  return (
    <ContextMenu onOpenChangeComplete={setMenuOpen}>
      <ContextMenuTrigger
        render={
          <div
            role="presentation"
            {...props(
              stripStyles.tab,
              closable && stripStyles.tabClosable,
              active && stripStyles.tabActive,
              active && hairline.ring,
            )}
            onMouseDown={(event) => {
              if (event.button === 1) event.preventDefault();
            }}
            onDoubleClick={() => strip.onKeep(tab.id)}
            onKeyDown={(event) => {
              if (event.key !== "Delete" || !closable) return;
              event.preventDefault();
              closeAndFocusSelected(tab.id);
            }}
            onAuxClick={(event) => {
              if (event.button === 1) strip.onClose(tab.id);
            }}
          />
        }
      >
        <ChatCardTrigger
          card={{
            label: tab.tooltip,
            chats: tab.cardEntries,
            footer:
              digit === undefined ? undefined : (
                <span {...props(stripStyles.keys)}>
                  <Kbd keys={[strip.mac ? "⌘" : "Ctrl"]} held={modifierHeld} />
                  <Kbd keys={[digit]} held={held.digit === digit} />
                </span>
              ),
          }}
          render={
            <Tabs.Tab
              ref={returnFocus}
              variant="bare"
              value={tab.id}
              aria-label={tabName(tab, mark)}
              aria-keyshortcuts={MOVE_SHORTCUTS}
              onKeyDown={(event) => {
                const step = readMoveStep(event);
                const target = position + step;

                if (step === 0 || target < 0 || target >= strip.tabs.length) return;
                event.preventDefault();
                const element = event.currentTarget;

                strip.onReorder(
                  strip.tabs
                    .map((entry) => entry.id)
                    .filter((id) => id !== tab.id)
                    .toSpliced(target, 0, tab.id),
                  tab.id,
                );
                requestAnimationFrame(() => element.focus());
              }}
              xstyle={[stripStyles.tabButton, !closable && stripStyles.tabButtonUnclosable]}
            />
          }
        >
          <span aria-hidden {...props(stripStyles.glyph)}>
            {marked ? (
              <TaskMark state={mark.state} unread={unread} />
            ) : (
              tab.glyph !== undefined && <Icon name={tab.glyph} size="sm" />
            )}
          </span>
          <span
            {...props(
              truncate,
              stripStyles.label,
              unread && stripStyles.labelUnread,
              tab.preview && stripStyles.labelPreview,
            )}
          >
            {tab.title}
          </span>
        </ChatCardTrigger>
        {rename !== undefined && !menuOpen && (
          <span {...props(stripStyles.rename)}>
            <Input
              aria-label={`Rename ${rename.from}`}
              autoFocus
              value={rename.name}
              xstyle={stripStyles.renameInput}
              onFocus={(event) => event.currentTarget.select()}
              onValueChange={(name) => setRename({ ...rename, name })}
              onBlur={commitRename}
              onDoubleClick={(event) => event.stopPropagation()}
              onKeyDown={(event) => {
                event.stopPropagation();

                if (event.key !== "Enter" && event.key !== "Escape") return;

                if (event.key === "Enter") commitRename();

                if (event.key === "Escape") setRename(undefined);

                requestAnimationFrame(() => returnFocus.current?.focus());
              }}
            />
          </span>
        )}
        {closable && (
          <span {...props(stripStyles.close, active && stripStyles.closeVisible)}>
            <Button
              size="xs"
              iconOnly
              icon="close"
              aria-label="Close tab"
              tabIndex={-1}
              onClick={() => strip.onClose(tab.id)}
            />
          </span>
        )}
      </ContextMenuTrigger>
      <ContextMenuContent aria-label={`${tab.title} tab actions`}>
        {tab.preview && (
          <ContextMenuItem icon="pin" onClick={() => strip.onKeep(tab.id)}>
            Keep Open
          </ContextMenuItem>
        )}
        {parent !== undefined && strip.onOpenParent !== undefined && (
          <ContextMenuItem icon="arrow-left" onClick={() => strip.onOpenParent?.(parent)}>
            Open Parent Chat
          </ContextMenuItem>
        )}
        <ContextMenuItem icon="plus" meta={shortcut("T")} onClick={strip.onNewTab}>
          New Tab
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem icon="close" meta={shortcut("W")} onClick={() => strip.onClose(tab.id)}>
          Close Tab
        </ContextMenuItem>
        <ContextMenuItem
          icon="circle-x"
          disabled={!closable}
          onClick={() => strip.onCloseOthers(tab.id)}
        >
          Close Other Tabs
        </ContextMenuItem>
        <ContextMenuItem
          icon="arrow-right"
          disabled={!rightClosable}
          onClick={() => strip.onCloseToRight(tab.id)}
        >
          Close Tabs to the Right
        </ContextMenuItem>
        {chatRow !== undefined && strip.chat !== undefined && (
          <>
            <ContextMenuSeparator />
            <ChatMenuItems
              chat={chatRow}
              title={chatDisplayTitle(chatRow)}
              pinned={strip.pinnedChatIds?.has(chatRow.id) === true}
              unread={unread}
              handlers={{
                ...(strip.chat.pin !== undefined
                  ? { onPin: () => strip.chat?.pin?.(chatRow) }
                  : {}),
                onRename: () => {
                  const title = chatDisplayTitle(chatRow);
                  setRename({ chatId: chatRow.id, from: title, name: title });
                },
                onMarkRead: () => strip.chat?.markRead(chatRow.id),
                onArchive: () => strip.chat?.archive(chatRow),
                onDelete: () => strip.chat?.remove(chatRow.id),
              }}
            />
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}

function RevealSelected({ list }: { readonly list: RefObject<HTMLDivElement | null> }): null {
  useMountEffect(() => {
    list.current
      ?.querySelector('[role="tab"][aria-selected="true"]')
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  });

  return null;
}

export function WindowTabStrip(strip: WindowTabStripProps): ReactElement {
  const { tabs, activeTabId, mac } = strip;
  const held = useHeldKeys();
  const listRef = useRef<HTMLDivElement>(null);

  const closeAndFocusSelected = (tabId: string): void => {
    flushSync(() => strip.onClose(tabId));
    listRef.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
  };

  return (
    <ChatCardGroup placement="tab">
      <Tabs.Root
        value={activeTabId}
        xstyle={stripStyles.strip}
        onValueChange={(tabId) => strip.onActivate(tabId)}
      >
        <Tabs.List aria-label="Tabs" xstyle={stripStyles.list}>
          <div ref={listRef} role="presentation" {...props(stripStyles.scroller)}>
            <SortableList
              ids={tabs.map((tab) => tab.id)}
              listRef={listRef}
              onPick={strip.onActivate}
              onReorder={strip.onReorder}
            >
              {tabs.map((tab, position) => (
                <SortableItem key={tab.id} id={tab.id} xstyle={stripStyles.slot}>
                  <TabView
                    tab={tab}
                    position={position}
                    active={tab.id === activeTabId}
                    closable={tabs.length > 1}
                    rightClosable={position < tabs.length - 1}
                    held={held}
                    strip={strip}
                    closeAndFocusSelected={closeAndFocusSelected}
                  />
                </SortableItem>
              ))}
            </SortableList>
            <RevealSelected key={activeTabId} list={listRef} />
          </div>
        </Tabs.List>
        <span {...props(stripStyles.control)}>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  iconOnly
                  icon="plus"
                  aria-label="New chat tab"
                  title={undefined}
                  onClick={strip.onNewTab}
                />
              }
            />
            <TooltipContent shortcut={[mac ? "⌘" : "Ctrl", "T"]}>New Chat Tab</TooltipContent>
          </Tooltip>
        </span>
      </Tabs.Root>
    </ChatCardGroup>
  );
}
