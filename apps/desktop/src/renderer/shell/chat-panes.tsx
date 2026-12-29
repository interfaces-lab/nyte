import type { Connection } from "@nyte-ai/sdk/connect";
import type {
  ActivityRecord,
  ChatsRow,
  IdChat,
  ModelsView,
  WorkspacesWorkspace,
} from "@nyte-ai/sdk/server";
import { basename, chatDisplayTitle, taskEnded, taskStateForChat } from "@nyte-ai/sdk/view";
import { Button } from "@nyte-ai/ui/button";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@nyte-ai/ui/context-menu";
import { Menu, MenuContent, MenuTrigger } from "@nyte-ai/ui/menu";
import { SplitPreviewIcon } from "@nyte-ai/ui/icon";
import { floatingSurfaceStyles } from "@nyte-ai/ui/styles/floating-surface.stylex";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { layer, radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role, shadow } from "@nyte-ai/ui/styles/vars.stylex";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { create, props } from "@stylexjs/stylex";
import {
  Activity,
  createContext,
  use,
  useEffectEvent,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import type { ReactElement, ReactNode, Ref } from "react";
import type { ComposerFocus } from "../composer/composer.tsx";
import type { DraftFolderOf } from "../composer/draft-folder.ts";
import { focusIfLost } from "../lib/focus-owner.ts";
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
import type { ChatScreenProps } from "../screens/chat-screen.tsx";
import { NewChatScreen } from "../screens/new-chat-screen.tsx";
import { useChatStage } from "../shared/published-stage.ts";
import type { ChatStage } from "../shared/published-stage.ts";
import { chatMenu, ChatMenuItems } from "../sidebar/chat-menu.tsx";
import { useDeleteChat } from "../sidebar/delete-chat.tsx";
import { WorkbenchRailSeat } from "../workbench/workbench-stage.tsx";
import { WorkbenchToggle } from "../workbench/workbench-toggle.tsx";
import { acceptChatDrops, useChatDrag } from "../layout/chat-drag.ts";
import type { ChatDrag } from "../layout/chat-drag.ts";
import {
  CARD_GAP,
  cardDrop,
  cardPane,
  FloatingPaneHeader,
  PaneAction,
  PaneActions,
  PaneBody,
  PaneHeader,
  PaneTitle,
} from "../chrome/pane-chrome.tsx";
import { usePersisted } from "../lib/persisted.ts";
import { preferences } from "../theme/appearance-store.ts";
import type { PaneStyle } from "../theme/appearance-store.ts";
import { CHAT_PANE_MIN_WIDTH, chatRules, MAX_CHAT_PANES } from "./chat-layout.ts";
import type { ChatLayout, ChatLayoutAction, ChatPane } from "./chat-layout.ts";
import { RenameTitle } from "./pane-menu.tsx";
import type { PaneChatActions } from "./pane-menu.tsx";

export interface ChatPaneServices {
  readonly connection: Connection;
  readonly mac: boolean;
  readonly disabled: boolean;
  readonly chats: readonly ChatsRow[];
  readonly rowFor: (chatId: IdChat) => ChatsRow | undefined;
  readonly blockedChatIds: ReadonlySet<IdChat>;
  readonly chatActions: PaneChatActions;
  readonly findParent: (chatId: IdChat) => IdChat | undefined;
  readonly onOpenParent: (parent: IdChat) => void;
  readonly modelsView: ModelsView | undefined;
  readonly activityRecords: readonly ActivityRecord[];
  readonly workspaces: readonly WorkspacesWorkspace[];
  readonly draftFolder: DraftFolderOf;
  readonly onLayoutAction: (action: ChatLayoutAction) => void;
  readonly onSelectFolder: (draft: string, folder: string | undefined) => void;
  readonly onPickFolder: (draft: string) => void;
  readonly onNewChat: (folder: string | undefined) => void;
  readonly onStartedChat: (draft: string, chat: IdChat) => void;
  readonly onShowDraft: (draft: string) => void;
  readonly onOpenChat: (child: IdChat, parent: IdChat, row: ChatsRow | undefined) => void;
  readonly onForked: (chat: IdChat) => void;
  readonly onMarkRead: ChatScreenProps["onMarkRead"];
  readonly onOpenInNewWindow: (pane: PaneNode<ChatPane>) => void;
}

const Services = createContext<ChatPaneServices | undefined>(undefined);

const COMFORTABLE: PaneMetrics = {
  gap: CARD_GAP.comfortable,
  min: { width: CHAT_PANE_MIN_WIDTH, height: 200 },
  strict: true,
};

const METRICS: Record<PaneStyle, PaneMetrics> = {
  comfortable: COMFORTABLE,
  compact: { ...COMFORTABLE, gap: CARD_GAP.compact },
};

const PROBE: ChatPane = { kind: "draft", draft: "probe" };

/** The narrowest the panes of a layout can get, with the gaps its pane style puts between them. */
export function chatLayoutMinWidth(layout: ChatLayout, style: PaneStyle): number {
  return minimumLength(layout.root, "row", METRICS[style]);
}

const styles = create({
  control: { display: "inline-flex", flexShrink: 0, WebkitAppRegion: "no-drag" },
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

/** A chat the sidebar hasn't loaded, as the server sent it to the pane that shows it. */
export function readRow(stage: ChatStage | undefined): ChatsRow | undefined {
  const chat = stage?.chat;

  if (stage === undefined || chat === undefined) return undefined;
  const run = stage.runs.at(-1);
  const at = run?.created_at ?? "";

  return {
    id: chat.id,
    title: chat.title,
    created_at: at,
    updated_at: at,
    sequence: "0",
    ...(chat.folder === undefined ? {} : { folder: chat.folder }),
    ...(chat.parent === undefined ? {} : { parent: chat.parent.chat }),
    ...(chat.archived === undefined ? {} : { archived: chat.archived }),
    ...(run?.status === undefined ? {} : { status: run.status }),
  };
}

function paneTitle(content: ChatPane, row: ChatsRow | undefined): string {
  if (content.kind === "draft") return "New Chat";

  return row === undefined ? "Chat" : chatDisplayTitle(row);
}

function renderChatPane(pane: PaneNode<ChatPane>): ReactNode {
  return <ChatPaneView pane={pane} />;
}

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
  const metrics = METRICS[usePersisted(preferences.paneStyle)];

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
      split !== layout && layoutFits(split.root, element.getBoundingClientRect(), metrics);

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
    services.onLayoutAction({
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
      fits: (target, edge) => handle.current?.fits?.(target, edge) !== false,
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
        onAction={(action) => services.onLayoutAction({ kind: "pane", action })}
        onSplit={(pane, edge) => services.onLayoutAction({ kind: "split", edge, pane })}
        onClose={(pane) => services.onLayoutAction({ kind: "close-pane", pane })}
        maxGroups={MAX_CHAT_PANES}
        renderPane={renderChatPane}
        paneLabel={(pane) =>
          paneTitle(
            pane.content,
            pane.content.kind === "chat" ? services.rowFor(pane.content.chat) : undefined,
          )
        }
        metrics={metrics}
        separatorLabel="Resize chat panes"
        separatorRule="none"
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
  const [renaming, setRenaming] = useState(false);
  const content = pane.content;
  const row = content.kind === "chat" ? services.rowFor(content.chat) : undefined;

  usePaneFocusTarget(() => composer.current?.focus({ preventScroll: true }));

  return (
    <>
      <PaneWhenFocused>
        <TypeToCompose input={composer} mac={services.mac} />
      </PaneWhenFocused>
      <ChatPaneHeader pane={pane} renaming={renaming} onRenaming={setRenaming} />
      <WorkbenchRailSeat taken={focused}>
        <PaneBody dims>
          {content.kind === "chat" ? (
            <Activity mode={shown ? "visible" : "hidden"}>
              <ChatScreen
                key={content.chat}
                connection={services.connection}
                chatId={content.chat}
                rowFolder={row?.folder}
                modelsView={services.modelsView}
                activityRecords={services.activityRecords}
                chats={services.chats}
                onOpenChat={services.onOpenChat}
                onForked={services.onForked}
                onRename={row === undefined ? undefined : () => setRenaming(true)}
                onNewChat={services.onNewChat}
                disabled={services.disabled}
                inputRef={composer}
                onMarkRead={services.onMarkRead}
                visible={shown}
              />
            </Activity>
          ) : (
            <NewChatScreen
              key={content.draft}
              draftId={content.draft}
              connection={services.connection}
              folder={services.draftFolder(content.draft)}
              workspaces={services.workspaces}
              modelsView={services.modelsView}
              disabled={services.disabled}
              inputRef={composer}
              onSelectFolder={(folder) => services.onSelectFolder(content.draft, folder)}
              onPickFolder={() => services.onPickFolder(content.draft)}
              onCreatedChat={(chatId) => services.onStartedChat(content.draft, chatId)}
              onShowDraft={() => services.onShowDraft(content.draft)}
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

function ChatPaneHeader({
  pane,
  renaming,
  onRenaming,
}: {
  readonly pane: PaneNode<ChatPane>;
  readonly renaming: boolean;
  readonly onRenaming: (renaming: boolean) => void;
}): ReactElement {
  const state = usePane();
  const actions = usePaneActions();
  const services = useServices();
  const Header = usePersisted(preferences.paneHeader) === "hover" ? FloatingPaneHeader : PaneHeader;
  const { mac, chatActions } = services;
  const chat = pane.content.kind === "chat" ? pane.content.chat : undefined;
  const stage = useChatStage(chat);
  const row = chat === undefined ? undefined : (services.rowFor(chat) ?? readRow(stage));
  const folder =
    pane.content.kind === "draft"
      ? services.draftFolder(pane.content.draft)
      : (stage?.folder ?? row?.folder);
  const parent = chat === undefined ? undefined : (services.findParent(chat) ?? row?.parent);
  const title = paneTitle(pane.content, row);

  const name = (
    <PaneTitle label={title} detail={folder === undefined ? undefined : basename(folder)} />
  );

  return (
    <Header edge={state.topStart ? "lead" : state.topEdge ? "top" : "inner"}>
      {parent !== undefined && (
        <span {...props(styles.control)}>
          <Button
            size="sm"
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
            onRename={(next) => chatActions.onRenameChat(row.id, next)}
            onDone={() => {
              onRenaming(false);
              focusIfLost(() => actions.dispatch("pane.focus"));
            }}
          />
        </span>
      ) : row === undefined ? (
        name
      ) : (
        <PaneChatMenu
          row={row}
          title={title}
          name={name}
          actions={chatActions}
          blockedChatIds={services.blockedChatIds}
          mac={mac}
          onRename={() => onRenaming(true)}
          onDone={() => actions.dispatch("pane.focus")}
        />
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
                <SplitPreviewIcon side={split.side} size="sm" />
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
    </Header>
  );
}

function PaneChatMenu({
  row,
  title,
  name,
  actions,
  blockedChatIds,
  mac,
  onRename,
  onDone,
}: {
  readonly row: ChatsRow;
  readonly title: string;
  readonly name: ReactElement;
  readonly actions: PaneChatActions;
  readonly blockedChatIds: ReadonlySet<IdChat>;
  readonly mac: boolean;
  readonly onRename: () => void;
  readonly onDone: () => void;
}): ReactElement {
  const state = taskStateForChat(row, blockedChatIds);
  const question = useDeleteChat({
    chatId: row.id,
    ended: taskEnded(state),
    readFamily: actions.readFamily,
    finalFocus: () => {
      onDone();

      return false;
    },
    onDelete: actions.onDeleteChat,
  });
  const items = (
    <ChatMenuItems
      title={title}
      chat={chatMenu(row, state)}
      archiveShortcut={mac ? ["⇧", "⌘", "A"] : ["Ctrl", "Shift", "A"]}
      onPin={(pinned) => actions.onPinChat(row.id, pinned)}
      onRename={onRename}
      onFork={() => actions.onForkChat(row.id)}
      onSettle={actions.settler(row)}
      onArchive={() => actions.onArchiveChat(row.id, row.archived !== true)}
      onDelete={question.ask}
    />
  );

  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger render={name} />
        <ContextMenuContent aria-label={`${title} actions`}>{items}</ContextMenuContent>
      </ContextMenu>
      <span {...props(styles.control)}>
        <Menu>
          <MenuTrigger
            render={<Button size="sm" iconOnly icon="more-horizontal" aria-label="Chat Actions" />}
          />
          <MenuContent align="start" aria-label={`${title} actions`}>
            {items}
          </MenuContent>
        </Menu>
      </span>
      {question.dialog}
    </>
  );
}

export function ChatDragGhost(): ReactElement | null {
  const drag = useChatDrag();

  if (drag === undefined) return null;

  return (
    <div
      aria-hidden
      {...props(
        text.sm,
        floatingSurfaceStyles.material,
        styles.ghost,
        hairline.ringAfter,
        styles.ghostAt(drag.point.x, drag.point.y),
      )}
    >
      {drag.title}
    </div>
  );
}
