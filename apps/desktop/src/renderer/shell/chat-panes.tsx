import type { Connection } from "@nyte-ai/sdk/connect";
import type {
  ActivityRecord,
  ChatsRow,
  IdChat,
  ModelsView,
  WorkspacesWorkspace,
} from "@nyte-ai/sdk/server";
import { chatDisplayTitle } from "@nyte-ai/sdk/view";
import { Button } from "@nyte-ai/ui/button";
import { SplitPreviewIcon } from "@nyte-ai/ui/icon";
import type { IconName } from "@nyte-ai/ui/icon";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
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
import { minimumLength } from "../layout/geometry.ts";
import type { PaneMetrics } from "../layout/geometry.ts";
import { TypeToCompose } from "../composer/type-to-compose.ts";
import {
  PaneLayout,
  PaneWhenFocused,
  usePane,
  usePaneFocusTarget,
} from "../layout/pane-layout.tsx";
import type { DropPreview, PaneLayoutHandle } from "../layout/pane-layout.tsx";
import { PaneActions, PaneHeader, PaneTitle } from "../layout/parts.tsx";
import { listGroups, listPanes } from "../layout/tree.ts";
import type { PaneNode } from "../layout/tree.ts";
import { ChatScreen } from "../screens/chat-screen.tsx";
import { NewChatScreen } from "../screens/new-chat-screen.tsx";
import { acceptChatDrops, useChatDrag } from "./chat-drag.ts";
import type { ChatDrag } from "./chat-drag.ts";
import { CHAT_PANE_MIN_WIDTH, MAX_CHAT_PANES } from "./tab-state.ts";
import type { ChatLayout, ChatPane, TabAction } from "./tab-state.ts";

/** What every chat pane of the tab on screen needs from the window. */
export interface ChatPaneServices {
  readonly connection: Connection;
  readonly tabId: string;
  readonly mac: boolean;
  readonly disabled: boolean;
  readonly chats: readonly ChatsRow[];
  readonly rowFor: (chatId: IdChat) => ChatsRow | undefined;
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

const METRICS: PaneMetrics = { gap: 1, min: { width: CHAT_PANE_MIN_WIDTH, height: 200 } };

/** The narrowest a tab's chat panes get side by side, for the workbench to leave them. */
export function chatLayoutMinWidth(layout: ChatLayout): number {
  return minimumLength(layout.root, "row", METRICS);
}

const styles = create({
  body: {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minWidth: 0,
    minHeight: 0,
  },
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
 * A sidebar chat dragged over them shows where it would land, and lands there on release.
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
    const across = hit.edge === "start" || hit.edge === "end";
    const width = element.getBoundingClientRect().width;
    const room =
      here || (groups < MAX_CHAT_PANES && (!across || (groups + 1) * CHAT_PANE_MIN_WIDTH <= width));

    return { ...hit, edge: room ? hit.edge : ("center" as const) };
  };

  const hover = useEffectEvent((drag: ChatDrag | undefined) => {
    const hit = drag === undefined ? undefined : place(drag);

    setDrop(hit === undefined ? null : { group: hit.group, edge: hit.edge });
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
      run: (command) => handle.current?.run(command),
      focusPane: (id) => handle.current?.focusPane(id),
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
        renderPane={renderChatPane}
        paneLabel={(pane) => paneTitle(pane.content, services.rowFor)}
        metrics={METRICS}
        separatorLabel="Resize chat panes"
        separatorRule="always"
        drop={drop}
      />
    </Services>
  );
}

function ChatPaneView({ pane }: { readonly pane: PaneNode<ChatPane> }): ReactElement {
  const services = useServices();
  const composer = useRef<ComposerFocus>(null);
  const content = pane.content;

  usePaneFocusTarget(() => composer.current?.focus({ preventScroll: true }));

  return (
    <>
      <PaneWhenFocused>
        <TypeToCompose input={composer} mac={services.mac} />
      </PaneWhenFocused>
      <ChatPaneHeader pane={pane} />
      <div {...props(styles.body)}>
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
                action: { kind: "replace", pane: pane.id, content: { kind: "chat", chat: chatId } },
              })
            }
          />
        )}
      </div>
    </>
  );
}

const SPLITS = [
  { side: "right", edge: "end", label: "Split Right", shift: false },
  { side: "down", edge: "bottom", label: "Split Down", shift: true },
] as const;

function splitShortcut(mac: boolean, shift: boolean): string[] {
  return mac ? [...(shift ? ["⇧"] : []), "⌘", "D"] : ["Ctrl", ...(shift ? ["Shift"] : []), "D"];
}

function ChatPaneHeader({ pane }: { readonly pane: PaneNode<ChatPane> }): ReactElement | null {
  const state = usePane();
  const services = useServices();

  if (state.groups < 2 && !state.zoomed) return null;
  const { mac, tabId, onTabAction } = services;
  const full = state.groups >= MAX_CHAT_PANES;

  return (
    <PaneHeader>
      <PaneTitle>{paneTitle(pane.content, services.rowFor)}</PaneTitle>
      <PaneActions>
        {!state.zoomed && (
          <>
            {SPLITS.map((split) => (
              <PaneButton
                key={split.side}
                label={split.label}
                shortcut={splitShortcut(mac, split.shift)}
                keys={`${mac ? "Meta" : "Control"}${split.shift ? "+Shift" : ""}+D`}
                disabled={full}
                onClick={() => onTabAction({ kind: "split", edge: split.edge, pane: pane.id })}
              >
                <SplitPreviewIcon side={split.side} />
              </PaneButton>
            ))}
            <PaneButton
              label="Open in New Window"
              icon="new-window"
              onClick={() => services.onOpenInNewWindow(pane)}
            />
          </>
        )}
        <PaneButton
          label={state.zoomed ? "Restore Pane" : "Maximize Pane"}
          icon={state.zoomed ? "minimize" : "expand"}
          onClick={() =>
            onTabAction({
              kind: "pane",
              tabId,
              action: { kind: "zoom", pane: state.zoomed ? null : pane.id },
            })
          }
        />
        <PaneButton
          label="Close Pane"
          icon="x"
          onClick={() => onTabAction({ kind: "close-pane", tabId, pane: pane.id })}
        />
      </PaneActions>
    </PaneHeader>
  );
}

function PaneButton({
  label,
  icon,
  shortcut,
  keys,
  disabled = false,
  onClick,
  children,
}: {
  readonly label: string;
  readonly icon?: IconName;
  readonly shortcut?: string[];
  readonly keys?: string;
  readonly disabled?: boolean;
  readonly onClick: () => void;
  readonly children?: ReactNode;
}): ReactElement {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            iconOnly
            icon={icon}
            aria-label={label}
            aria-keyshortcuts={keys}
            disabled={disabled}
            onClick={onClick}
          >
            {children}
          </Button>
        }
      />
      <TooltipContent shortcut={shortcut}>{label}</TooltipContent>
    </Tooltip>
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
