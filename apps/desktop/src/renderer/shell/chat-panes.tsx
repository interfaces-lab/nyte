import type { Connection } from "@nyte-ai/sdk/connect";
import type {
  ActivityRecord,
  ChatsRow,
  IdChat,
  ModelsView,
  WorkspacesWorkspace,
} from "@nyte-ai/sdk/server";
import { basename, chatDisplayTitle } from "@nyte-ai/sdk/view";
import { Button } from "@nyte-ai/ui/button";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@nyte-ai/ui/context-menu";
import { SplitPreviewIcon } from "@nyte-ai/ui/icon";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { layer, radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role, shadow } from "@nyte-ai/ui/styles/vars.stylex";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { create, props } from "@stylexjs/stylex";
import { createContext, use, useEffectEvent, useImperativeHandle, useRef, useState } from "react";
import type { ReactElement, ReactNode, Ref } from "react";
import type { ComposerFocus } from "../composer/composer.tsx";
import { dropAt } from "../layout/drop.ts";
import { layoutFits, minimumLength } from "../layout/geometry.ts";
import type { PaneMetrics } from "../layout/geometry.ts";
import { TypeToCompose } from "../composer/type-to-compose.ts";
import {
  PaneLayout,
  PaneWhenFocused,
  usePane,
  usePaneActions,
  usePaneFocusTarget,
} from "../layout/pane-layout.tsx";
import type { DropPreview, PaneLayoutHandle } from "../layout/pane-layout.tsx";
import { listGroups, listPanes, reduceLayout } from "../layout/tree.ts";
import type { PaneNode } from "../layout/tree.ts";
import { ChatScreen } from "../screens/chat-screen.tsx";
import { NewChatScreen } from "../screens/new-chat-screen.tsx";
import { useChatStage } from "../screens/published-stage.ts";
import { WorkbenchRailSeat } from "../workbench/workbench-stage.tsx";
import { WorkbenchToggle } from "../workbench/workbench-toggle.tsx";
import { acceptChatDrops, useChatDrag } from "./chat-drag.ts";
import type { ChatDrag } from "./chat-drag.ts";
import {
  CARD_GAP,
  cardDrop,
  cardPane,
  PaneAction,
  PaneActions,
  PaneBody,
  PaneHeader,
  PaneTitle,
} from "./pane-chrome.tsx";
import { CHAT_PANE_MIN_WIDTH, chatRules, MAX_CHAT_PANES, paneMenu } from "./tab-state.ts";
import type { ChatLayout, ChatPane, TabAction } from "./tab-state.ts";
import { NewTabButton, RenameTitle, TabMenuItems } from "./tab-strip.tsx";
import type { TabStripProps } from "./tab-strip.tsx";

/** What every chat pane of the tab on screen needs from the window. */
export interface ChatPaneServices {
  readonly connection: Connection;
  readonly tabId: string;
  readonly mac: boolean;
  readonly disabled: boolean;
  readonly chats: readonly ChatsRow[];
  readonly rowFor: (chatId: IdChat) => ChatsRow | undefined;
  /** The chats that wait on the person, whose runs count as going. */
  readonly blockedChatIds: ReadonlySet<IdChat>;
  /** The window's tabs. With one there is no strip, and the first pane's header stands in for it. */
  readonly tabs: Omit<TabStripProps, "mac">;
  /** The chat that started this one, which its header offers a way back to. */
  readonly findParent: (chatId: IdChat) => IdChat | undefined;
  readonly onOpenParent: (parent: IdChat) => void;
  readonly modelsView: ModelsView | undefined;
  readonly activityRecords: readonly ActivityRecord[];
  readonly workspaces: readonly WorkspacesWorkspace[];
  readonly draftFolder: string | undefined;
  readonly onTabAction: (action: TabAction) => void;
  readonly onSelectFolder: (folder: string | undefined) => void;
  readonly onPickFolder: () => void;
  readonly onOpenChat: (
    child: IdChat,
    parent: IdChat,
    row: ChatsRow | undefined,
    intent?: "next-to-parent",
  ) => void;
  readonly onMarkRead: (chatId: IdChat) => void;
  /** Moves the pane to a window of its own. */
  readonly onOpenInNewWindow: (pane: PaneNode<ChatPane>) => void;
}

const Services = createContext<ChatPaneServices | undefined>(undefined);

const METRICS: PaneMetrics = { gap: CARD_GAP, min: { width: CHAT_PANE_MIN_WIDTH, height: 200 } };

const PROBE: ChatPane = { kind: "draft", draft: "probe" };

/** The narrowest a tab's chat panes get side by side, for the workbench to leave them. */
export function chatLayoutMinWidth(layout: ChatLayout): number {
  return minimumLength(layout.root, "row", METRICS);
}

const styles = create({
  control: { display: "inline-flex", flexShrink: 0, WebkitAppRegion: "no-drag" },
  preview: { fontStyle: "italic" },
  renameSlot: {
    display: "flex",
    flex: "0 1 auto",
    width: 240,
    minWidth: 0,
    WebkitAppRegion: "no-drag",
  },
  rename: { flex: 1, minWidth: 0 },
  ghost: {
    position: "fixed",
    insetBlockStart: 0,
    insetInlineStart: 0,
    zIndex: layer.dragPreview,
    maxWidth: 240,
    paddingBlock: space.s1,
    paddingInline: space.s2,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    borderRadius: radius.control,
    backgroundColor: role.bgElevated,
    color: role.contentPrimary,
    "--nyte-hairline-elevation": shadow.shadowLg,
    pointerEvents: "none",
  },
  ghostAt: (x: number, y: number) => ({
    transform: `translate(${String(x + 12)}px, ${String(y + 12)}px)`,
  }),
});

function useServices(): ChatPaneServices {
  const services = use(Services);

  if (services === undefined) throw new Error("A chat pane renders inside ChatPanes.");

  return services;
}

function paneTitle(content: ChatPane, rowFor: ChatPaneServices["rowFor"]): string {
  if (content.kind === "draft") return "New Chat";
  const row = rowFor(content.chat);

  return row === undefined ? "Chat" : chatDisplayTitle(row);
}

function renderChatPane(pane: PaneNode<ChatPane>): ReactNode {
  return <ChatPaneView pane={pane} />;
}

/**
 * The chat panes of one window tab: one chat or New Chat per pane, split side by side or stacked.
 * The layout engine places them; this owns what a split and a close mean for the tab, and dresses
 * each pane as a card on the window. A pane's first row is the one title it has: the chat's name
 * with the menu its tab would carry, its folder, then the pane's actions, which name what they ask
 * of the engine. The top start pane offers New Chat Tab while the window has one tab. Under its
 * header the focused pane seats the closed workbench's rail at its end edge. A sidebar chat
 * dragged over the panes shows where it would land, and lands there on release.
 */
export function ChatPanes({
  layout,
  services,
  ref,
}: {
  readonly layout: ChatLayout;
  readonly services: ChatPaneServices;
  readonly ref?: Ref<PaneLayoutHandle>;
}): ReactElement {
  const handle = useRef<PaneLayoutHandle>(null);
  const [drop, setDrop] = useState<DropPreview | null>(null);

  const place = (drag: ChatDrag) => {
    const element = handle.current?.element();

    if (element === null || element === undefined) return undefined;
    const groups = listGroups(layout.root).length;
    const hit = dropAt(element, drag.point, { center: groups > 1 });

    if (hit === undefined) return undefined;
    const target = listPanes(layout.root).find((pane) => pane.id === hit.pane);

    if (target?.content.kind === "chat" && target.content.chat === drag.chatId) return undefined;
    const here = listPanes(layout.root).some(
      (pane) => pane.content.kind === "chat" && pane.content.chat === drag.chatId,
    );

    if (here || hit.edge === "center") return hit;
    const split = reduceLayout(
      layout,
      {
        kind: "open",
        content: PROBE,
        place: { kind: "beside", target: hit.group, edge: hit.edge },
      },
      chatRules(() => "probe"),
    );
    const room =
      split !== layout && layoutFits(split.root, element.getBoundingClientRect(), METRICS);

    return { ...hit, edge: room ? hit.edge : ("center" as const) };
  };

  const hover = useEffectEvent((drag: ChatDrag | undefined) => {
    const hit = drag === undefined ? undefined : place(drag);

    setDrop((shown) =>
      hit === undefined
        ? null
        : shown?.group === hit.group && shown.edge === hit.edge
          ? shown
          : { group: hit.group, edge: hit.edge },
    );
  });

  const land = useEffectEvent((drag: ChatDrag) => {
    const hit = place(drag);

    if (hit === undefined) return;
    services.onTabAction({
      kind: "drop-chat",
      chatId: drag.chatId,
      pane: hit.pane,
      edge: hit.edge,
    });
  });

  useImperativeHandle(
    ref,
    () => ({
      dispatch: (action, target) => handle.current?.dispatch(action, target),
      element: () => handle.current?.element() ?? null,
    }),
    [],
  );

  useMountEffect(() =>
    acceptChatDrops({ hover: (drag) => hover(drag), drop: (drag) => land(drag) }),
  );

  return (
    <Services value={services}>
      <PaneLayout
        ref={handle}
        layout={layout}
        onAction={(action) => services.onTabAction({ kind: "pane", tabId: services.tabId, action })}
        onSplit={(pane, edge) => services.onTabAction({ kind: "split", edge, pane })}
        onClose={(pane) =>
          services.onTabAction({ kind: "close-pane", tabId: services.tabId, pane })
        }
        maxGroups={MAX_CHAT_PANES}
        renderPane={renderChatPane}
        paneLabel={(pane) => paneTitle(pane.content, services.rowFor)}
        metrics={METRICS}
        separatorLabel="Resize chat panes"
        paneStyle={cardPane}
        drop={drop}
        dropStyle={cardDrop}
      />
    </Services>
  );
}

function ChatPaneView({ pane }: { readonly pane: PaneNode<ChatPane> }): ReactElement {
  const services = useServices();
  const { focused, shown } = usePane();
  const composer = useRef<ComposerFocus>(null);
  const content = pane.content;

  usePaneFocusTarget(() => composer.current?.focus({ preventScroll: true }));

  return (
    <>
      <PaneWhenFocused>
        <TypeToCompose input={composer} mac={services.mac} />
      </PaneWhenFocused>
      <ChatPaneHeader pane={pane} />
      <WorkbenchRailSeat taken={focused}>
        <PaneBody dims>
          {content.kind === "chat" ? (
            <ChatScreen
              key={content.chat}
              connection={services.connection}
              chatId={content.chat}
              fallbackFolder={services.rowFor(content.chat)?.folder ?? services.draftFolder}
              modelsView={services.modelsView}
              activityRecords={services.activityRecords}
              chats={services.chats}
              onOpenChat={services.onOpenChat}
              disabled={services.disabled}
              inputRef={composer}
              onMarkRead={services.onMarkRead}
              visible={shown}
            />
          ) : (
            <NewChatScreen
              key={content.draft}
              draftId={content.draft}
              connection={services.connection}
              folder={services.draftFolder}
              workspaces={services.workspaces}
              modelsView={services.modelsView}
              disabled={services.disabled}
              inputRef={composer}
              onSelectFolder={services.onSelectFolder}
              onPickFolder={services.onPickFolder}
              onCreatedChat={(chatId) =>
                services.onTabAction({
                  kind: "pane",
                  tabId: services.tabId,
                  action: {
                    kind: "replace",
                    pane: pane.id,
                    content: { kind: "chat", chat: chatId },
                  },
                })
              }
            />
          )}
        </PaneBody>
      </WorkbenchRailSeat>
    </>
  );
}

const SPLITS = [
  { side: "right", action: "pane.split.right", label: "Split Right", shift: false },
  { side: "down", action: "pane.split.down", label: "Split Down", shift: true },
] as const;

function splitShortcut(mac: boolean, shift: boolean): string[] {
  return mac ? [...(shift ? ["⇧"] : []), "⌘", "D"] : ["Ctrl", ...(shift ? ["Shift"] : []), "D"];
}

function ChatPaneHeader({ pane }: { readonly pane: PaneNode<ChatPane> }): ReactElement {
  const state = usePane();
  const actions = usePaneActions();
  const services = useServices();
  const [renaming, setRenaming] = useState(false);
  const { mac, tabId, tabs } = services;
  const chat = pane.content.kind === "chat" ? pane.content.chat : undefined;
  const row = chat === undefined ? undefined : services.rowFor(chat);
  const stage = useChatStage(chat);
  const folder = chat === undefined ? undefined : (stage?.folder ?? row?.folder);
  const parent = chat === undefined ? undefined : services.findParent(chat);
  const title = paneTitle(pane.content, services.rowFor);
  const preview = tabs.tabs.find((tab) => tab.id === tabId)?.preview === true;
  const menu = paneMenu(row, preview, services.blockedChatIds);

  const name = (
    <PaneTitle
      label={preview ? <span {...props(styles.preview)}>{title}</span> : title}
      detail={folder === undefined ? undefined : basename(folder)}
      onDoubleClick={preview ? () => tabs.onKeep(tabId) : undefined}
    />
  );

  return (
    <PaneHeader edge={state.topStart ? "lead" : state.topEdge ? "top" : "inner"}>
      {parent !== undefined && (
        <span {...props(styles.control)}>
          <Button
            iconOnly
            icon="arrow-left"
            aria-label="Back to parent chat"
            onClick={() => services.onOpenParent(parent)}
          />
        </span>
      )}
      {renaming && row !== undefined ? (
        <span {...props(styles.renameSlot)}>
          <RenameTitle
            title={title}
            xstyle={styles.rename}
            onRename={(next) => tabs.onRenameChat(row.id, next)}
            onDone={() => setRenaming(false)}
          />
        </span>
      ) : !menu.keepOpen && menu.chat === undefined ? (
        name
      ) : (
        <ContextMenu>
          <ContextMenuTrigger render={name} />
          <ContextMenuContent aria-label={`${title} actions`}>
            <TabMenuItems
              title={title}
              menu={menu}
              mac={mac}
              onKeep={() => tabs.onKeep(tabId)}
              onClose={() => tabs.onClose(tabId)}
              onCloseOthers={() => tabs.onCloseOthers(tabId)}
              onCloseRight={() => tabs.onCloseRight(tabId)}
              onPinChat={tabs.onPinChat}
              onRename={() => setRenaming(true)}
              onForkChat={tabs.onForkChat}
            />
          </ContextMenuContent>
        </ContextMenu>
      )}
      {tabs.tabs.length < 2 && state.topStart && (
        <span {...props(styles.control)}>
          <NewTabButton mac={mac} onNewTab={tabs.onNewTab} />
        </span>
      )}
      <PaneActions>
        {!state.zoomed && (
          <>
            {SPLITS.map((split) => (
              <PaneAction
                key={split.side}
                label={split.label}
                shortcut={splitShortcut(mac, split.shift)}
                keys={`${mac ? "Meta" : "Control"}${split.shift ? "+Shift" : ""}+D`}
                disabled={!actions.can(split.action)}
                onClick={() => actions.dispatch(split.action)}
              >
                <SplitPreviewIcon side={split.side} />
              </PaneAction>
            ))}
            <PaneAction
              label="Open in New Window"
              icon="new-window"
              onClick={() => services.onOpenInNewWindow(pane)}
            />
          </>
        )}
        {actions.can("pane.zoom") && (
          <PaneAction
            label={state.zoomed ? "Restore Pane" : "Maximize Pane"}
            icon={state.zoomed ? "minimize" : "expand"}
            onClick={() => actions.dispatch("pane.zoom")}
          />
        )}
        {actions.can("pane.close") && (
          <PaneAction label="Close Pane" icon="x" onClick={() => actions.dispatch("pane.close")} />
        )}
        {folder !== undefined && (
          <WorkbenchToggle folder={folder} mac={mac} primary={state.focused} />
        )}
      </PaneActions>
    </PaneHeader>
  );
}

/** The dragged chat's name, following the pointer until it lands. */
export function ChatDragGhost(): ReactElement | null {
  const drag = useChatDrag();

  if (drag === undefined) return null;

  return (
    <div
      aria-hidden
      {...props(
        text.sm,
        styles.ghost,
        hairline.ringAfter,
        styles.ghostAt(drag.point.x, drag.point.y),
      )}
    >
      {drag.title}
    </div>
  );
}
