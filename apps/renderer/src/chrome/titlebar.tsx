import { props } from "@stylexjs/stylex";
import { useState, useSyncExternalStore } from "react";
import type { ReactElement, ReactNode, Ref } from "react";
import type { IdChat } from "@nyte-ai/sdk/server";
import { ConfirmDialog, createConfirmHandle } from "@nyte-ai/ui/alert-dialog";
import { Button } from "@nyte-ai/ui/button";
import { PanelToggleIcon } from "@nyte-ai/ui/icon";
import type { IconName } from "@nyte-ai/ui/icon";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { Toggle } from "@nyte-ai/ui/toggle";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { NeedsYou } from "./needs-you.tsx";
import type { WindowTabItem } from "./tab-items.ts";
import { titlebarStyles } from "./titlebar.stylex.ts";
import { WindowTabStrip } from "./window-tab-strip.tsx";
import type { WindowTabChatActions } from "./window-tab-strip.tsx";

interface TabChatConfirmation {
  readonly kind: "delete" | "archive-working";
  readonly chatId: IdChat;
}

export interface TitlebarTabStripConfig {
  readonly tabs: readonly WindowTabItem[];
  readonly activeTabId: string;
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

export interface TitlebarProps {
  readonly sidebarOpen: boolean;
  readonly onToggleSidebar: () => void;
  readonly sidebarSlotRef?: Ref<HTMLSpanElement>;
  readonly mac: boolean;
  readonly desktop?: boolean;
  readonly tabStrip?: TitlebarTabStripConfig;
  readonly title?: string;
  readonly parentChatId?: IdChat;
  readonly onOpenParent?: (parent: IdChat) => void;
  readonly needsYouExtraCount?: number;
  readonly needsYouExtraUrgent?: boolean;
  readonly trailing?: ReactNode;
}

function readWindowFocused(): boolean {
  return typeof document === "undefined" ? true : document.hasFocus();
}

function watchWindowFocus(notice: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  window.addEventListener("focus", notice);
  window.addEventListener("blur", notice);

  return () => {
    window.removeEventListener("focus", notice);
    window.removeEventListener("blur", notice);
  };
}

function SessionTitle({
  title,
  parentChatId,
  onOpenParent,
}: {
  readonly title: string;
  readonly parentChatId?: IdChat;
  readonly onOpenParent?: (parent: IdChat) => void;
}): ReactElement {
  return (
    <span {...props(titlebarStyles.sessionTitleGroup)}>
      {parentChatId !== undefined && onOpenParent !== undefined && (
        <span {...props(titlebarStyles.control)}>
          <Button
            iconOnly
            icon="arrow-left"
            aria-label="Back to parent chat"
            onClick={() => onOpenParent(parentChatId)}
          />
        </span>
      )}
      <span title={title} {...props(text.sm, truncate, titlebarStyles.sessionTitle)}>
        {title}
      </span>
    </span>
  );
}

function TitlebarTabStrip({
  config,
  mac,
}: {
  readonly config: TitlebarTabStripConfig;
  readonly mac: boolean;
}): ReactElement {
  const [confirmDialog] = useState(() => createConfirmHandle<TabChatConfirmation>());
  const rawChat = config.chat;

  const confirmedChat: WindowTabChatActions | undefined =
    rawChat === undefined
      ? undefined
      : {
          ...rawChat,
          archive: (chat) => {
            const working =
              chat.status === "queued" ||
              chat.status === "running" ||
              chat.status === "stopping" ||
              chat.status === "unresponsive";

            if (chat.archived !== true && working) {
              confirmDialog.openWithPayload({ kind: "archive-working", chatId: chat.id });

              return;
            }
            rawChat.archive(chat);
          },
          remove: (chatId) => confirmDialog.openWithPayload({ kind: "delete", chatId }),
        };

  return (
    <>
      <WindowTabStrip
        tabs={config.tabs}
        activeTabId={config.activeTabId}
        mac={mac}
        pinnedChatIds={config.pinnedChatIds}
        onActivate={config.onActivate}
        onClose={config.onClose}
        onKeep={config.onKeep}
        onOpenParent={config.onOpenParent}
        onNewTab={config.onNewTab}
        onReorder={config.onReorder}
        onCloseOthers={config.onCloseOthers}
        onCloseToRight={config.onCloseToRight}
        chat={confirmedChat}
      />
      <ConfirmDialog handle={confirmDialog}>
        {({ kind, chatId }) =>
          kind === "delete"
            ? {
                title: "Delete Chat",
                confirmLabel: "Delete Chat",
                description:
                  "The chat disappears now. Undo from the notification before it closes.",
                onConfirm: () => {
                  confirmDialog.close();
                  rawChat?.remove(chatId);
                },
              }
            : {
                title: "Archive Working Chat",
                description:
                  "It keeps working in the archive. Restore it from the Archived filter.",
                confirmLabel: "Archive Chat",
                onConfirm: () => {
                  confirmDialog.close();
                  const row = config.tabs.find((tab) => tab.chatId === chatId)?.chatRow;

                  if (row !== undefined) rawChat?.archive(row);
                },
              }
        }
      </ConfirmDialog>
    </>
  );
}

export function PanelToggle({
  label,
  tip,
  shortcut,
  ariaShortcut,
  panel,
  ...toggle
}: {
  readonly label: string;
  readonly tip: string;
  readonly shortcut?: readonly string[];
  readonly ariaShortcut?: string;
  readonly panel?: "left" | "right";
  readonly id?: string;
  readonly icon?: IconName;
  readonly pressed: boolean;
  readonly onPressedChange: () => void;
}): ReactElement {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Toggle
            iconOnly
            indicator="glyph"
            aria-label={label}
            aria-keyshortcuts={ariaShortcut}
            title={undefined}
            {...toggle}
          >
            {panel !== undefined && <PanelToggleIcon side={panel} visible={toggle.pressed} />}
          </Toggle>
        }
      />
      <TooltipContent shortcut={shortcut}>{tip}</TooltipContent>
    </Tooltip>
  );
}

export function Titlebar({
  sidebarOpen,
  onToggleSidebar,
  sidebarSlotRef,
  mac,
  desktop = true,
  tabStrip,
  title,
  parentChatId,
  onOpenParent,
  needsYouExtraCount = 0,
  needsYouExtraUrgent = false,
  trailing,
}: TitlebarProps): ReactElement {
  const focused = useSyncExternalStore(watchWindowFocus, readWindowFocused, () => true);

  return (
    <header {...props(titlebarStyles.bar, !focused && titlebarStyles.windowInactive)}>
      <span
        ref={sidebarSlotRef}
        {...props(titlebarStyles.sidebarSlot, !sidebarOpen && titlebarStyles.sidebarSlotHidden)}
      >
        <span {...props(titlebarStyles.actionTrack)}>
          <PanelToggle
            panel="left"
            label={`${sidebarOpen ? "Hide" : "Show"} sidebar`}
            tip={`${sidebarOpen ? "Hide" : "Show"} Sidebar`}
            shortcut={[mac ? "⌘" : "Ctrl", "B"]}
            ariaShortcut={mac ? "Meta+B" : "Control+B"}
            pressed={sidebarOpen}
            onPressedChange={onToggleSidebar}
          />
        </span>
      </span>
      <div {...props(titlebarStyles.contentArea, desktop && titlebarStyles.contentAreaBare)}>
        <span {...props(titlebarStyles.center)}>
          {tabStrip !== undefined ? (
            <TitlebarTabStrip config={tabStrip} mac={mac} />
          ) : (
            <span {...props(titlebarStyles.titleSlot)}>
              {title !== undefined && (
                <SessionTitle
                  title={title}
                  parentChatId={parentChatId}
                  onOpenParent={onOpenParent}
                />
              )}
            </span>
          )}
        </span>
        <span {...props(titlebarStyles.trailing)}>
          {trailing}
          <span {...props(titlebarStyles.control)}>
            <NeedsYou
              extraWaitingCount={needsYouExtraCount}
              extraUrgent={needsYouExtraUrgent}
            />
          </span>
        </span>
      </div>
    </header>
  );
}
