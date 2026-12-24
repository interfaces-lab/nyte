import { useWindowDimensions } from "react-native";
import { router } from "expo-router";
import { Stack } from "expo-router/stack";
import { css, html } from "react-strict-dom";
import { useModelsFeed } from "@nyte-ai/sdk/react";
import type { ChatsRow } from "@nyte-ai/sdk/server";
import {
  CONTEXT_WARNING_PERCENT,
  chatContext,
  contextPercent,
  formatTokens,
} from "@nyte-ai/sdk/view";
import { useSessionActions } from "../inbox/session-actions.ts";
import { GlassSurface } from "../ui/glass.tsx";
import { pushMenuAction } from "../ui/navigation-menu.tsx";
import { terminalsHref } from "../terminal/terminal-list.ts";
import { sizes, space, textStyles } from "../ui/theme.ts";
import { useChatStructure } from "./active-chat.tsx";
import type { ChatStructure } from "./active-chat.tsx";
import { useFork } from "./chat-actions.ts";

export function ChatHeader() {
  const active = useChatStructure();
  const actions = useSessionActions(active.host.status);
  const row = chatRowOrHeader(active);
  const pinned = row.pinned === true;
  const startedByAgent = (active.header?.parent ?? row.parent) !== undefined;
  const fork = useFork();
  const models = useModelsFeed(active.connection);
  const context = chatContext(
    active.header?.context,
    active.header?.model,
    models.status === "ready" ? models.data : undefined,
  );
  const percent = context === undefined ? undefined : contextPercent(context);

  return (
    <>
      <Stack.Screen
        options={{
          title: active.title,
          // WARNING: the native stack calls headerTitle as a function, so a component with hooks there takes over the screen's hooks.
          headerTitle: renderChatTitle,
          // WARNING: screens sets the edge only on push or when this changes, so flip it once the transcript mounts.
          scrollEdgeEffects: active.hasSnapshot ? SOFT_HEADER : HIDDEN_EDGES,
        }}
      />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel="Chat options">
          {context === undefined || percent === undefined ? null : (
            <Stack.Toolbar.Menu inline>
              <Stack.Toolbar.MenuAction
                icon={percent >= CONTEXT_WARNING_PERCENT ? "gauge.high" : "gauge.medium"}
                subtitle={`${formatTokens(context.tokens)} of ${formatTokens(context.window)} tokens`}
                disabled
              >
                {`${String(percent)}% of Context Used`}
              </Stack.Toolbar.MenuAction>
            </Stack.Toolbar.Menu>
          )}
          <Stack.Toolbar.Menu inline>
            {pushMenuAction({
              href: `/changes/${active.id}`,
              icon: "doc.on.doc",
              children: "Changed Files",
            })}
            {pushMenuAction({
              href: terminalsHref({ kind: "chat", chat: active.id }, active.folder),
              icon: "apple.terminal",
              children: "Terminals",
            })}
            {active.parent === undefined ? (
              <Stack.Toolbar.MenuAction
                icon="cpu"
                onPress={() => router.push({ pathname: "/model", params: { chat: active.id } })}
              >
                Model…
              </Stack.Toolbar.MenuAction>
            ) : null}
            <Stack.Toolbar.MenuAction icon="pencil" onPress={() => actions.rename(row)}>
              Rename Chat…
            </Stack.Toolbar.MenuAction>
            {startedByAgent ? null : (
              <Stack.Toolbar.MenuAction
                icon={pinned ? "pin.slash" : "pin"}
                onPress={() => actions.togglePin(row)}
              >
                {pinned ? "Unpin Chat" : "Pin Chat"}
              </Stack.Toolbar.MenuAction>
            )}
            <Stack.Toolbar.MenuAction
              icon="arrow.branch"
              disabled={active.activeRun !== undefined}
              onPress={() => fork()}
            >
              Fork Chat
            </Stack.Toolbar.MenuAction>
          </Stack.Toolbar.Menu>
          {startedByAgent ? null : (
            <Stack.Toolbar.MenuAction
              icon="trash"
              destructive
              onPress={() => actions.remove(row, leave)}
            >
              Delete Chat
            </Stack.Toolbar.MenuAction>
          )}
        </Stack.Toolbar.Menu>
      </Stack.Toolbar>
    </>
  );
}

function leave(): void {
  if (router.canGoBack()) router.back();
  else router.replace("/");
}

function chatRowOrHeader(active: ChatStructure): ChatsRow {
  if (active.row !== undefined) return active.row;
  const at = active.lastTurnCreatedAt ?? "";

  return {
    id: active.id,
    title: active.title,
    created_at: at,
    updated_at: at,
    sequence: active.readThrough ?? "0",
    status: active.activeRun?.status,
    archived: active.header?.archived,
  };
}

const SOFT_HEADER = { top: "soft", bottom: "soft" } as const;

const HIDDEN_EDGES = { top: "hidden", bottom: "hidden" } as const;

const BAR_EDGE_MARGIN = space.sheet;

const TITLE_GAP = space.control;

const BAR_ITEM_SPAN = BAR_EDGE_MARGIN + sizes.target + TITLE_GAP;

function renderChatTitle(props: { children: string }) {
  return <ChatTitle {...props} />;
}

function ChatTitle({ children: title }: { children: string }) {
  const windowWidth = useWindowDimensions().width;
  const maxWidth = windowWidth - 2 * BAR_ITEM_SPAN;

  if (title === "") return null;

  return (
    <GlassSurface variant="compact">
      <html.span role="heading" style={[textStyles.hostName, styles.title(maxWidth)]}>
        {title}
      </html.span>
    </GlassSurface>
  );
}

const styles = css.create({
  title: (maxWidth: number) => ({
    boxSizing: "border-box",
    maxWidth,
    paddingInline: sizes.chipPadding,
    lineClamp: 1,
    textAlign: "center",
  }),
});
