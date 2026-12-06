import { use } from "react";
import { Keyboard, useWindowDimensions } from "react-native";
import { router } from "expo-router";
import { Stack } from "expo-router/stack";
import { css, html } from "react-strict-dom";
import { openOnMacMenuAction, useOpenOnMac } from "../remote/open-on-mac.tsx";
import { GLASS_TITLE_INSET, GlassTitle } from "../ui/glass.tsx";
import { haptic } from "../ui/haptics.ts";
import { PaneWidth } from "../ui/layout.tsx";
import { pushMenuAction } from "../ui/navigation-menu.tsx";
import { sizes, space, textStyles } from "../ui/theme.ts";
import { toast } from "../ui/toast.tsx";
import { useActiveChat } from "./active-chat.tsx";

/**
 * The chat's native header: the back button, its title in a glass capsule in the middle, and the
 * ··· menu. The transcript scrolls under it with a soft edge.
 */
export function ChatHeader() {
  const active = useActiveChat();
  const actions = active.actions;
  const mac = useOpenOnMac("chat.open");
  const pinned = active.row?.pinned === true;

  const chooseModel = () => {
    if (active.away !== undefined) {
      haptic("error");
      toast.error("Can't change the model", active.away);

      return;
    }

    Keyboard.dismiss();
    router.push({
      pathname: "/model",
      params: { session: active.session, head: active.head ?? "main" },
    });
  };

  return (
    <>
      <Stack.Screen
        options={{
          title: active.title,
          // WARNING: the native stack calls headerTitle as a function, so a component with hooks there takes over the screen's hooks.
          headerTitle: renderChatTitle,
          // WARNING: screens sets the edge only on push or when this changes, so flip it once the transcript mounts.
          scrollEdgeEffects: active.chat.view === undefined ? HIDDEN_EDGES : SOFT_EDGES,
        }}
      />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel="Chat options">
          <Stack.Toolbar.Menu inline>
            {pushMenuAction({
              href: `/changes/${active.session}`,
              icon: "doc.on.doc",
              children: "Changed Files",
            })}
            <Stack.Toolbar.MenuAction icon="cpu" onPress={chooseModel}>
              Model…
            </Stack.Toolbar.MenuAction>
            <Stack.Toolbar.MenuAction icon="pencil" onPress={actions.rename}>
              Rename Chat…
            </Stack.Toolbar.MenuAction>
            <Stack.Toolbar.MenuAction
              icon={pinned ? "pin.slash" : "pin"}
              onPress={actions.togglePin}
            >
              {pinned ? "Unpin Chat" : "Pin Chat"}
            </Stack.Toolbar.MenuAction>
            {openOnMacMenuAction(mac, () => ({ session: active.session }))}
          </Stack.Toolbar.Menu>
          <Stack.Toolbar.MenuAction icon="trash" destructive onPress={actions.remove}>
            Delete Chat
          </Stack.Toolbar.MenuAction>
        </Stack.Toolbar.Menu>
      </Stack.Toolbar>
    </>
  );
}

const SOFT_EDGES = { top: "soft", bottom: "soft" } as const;

const HIDDEN_EDGES = { top: "hidden", bottom: "hidden" } as const;

const BAR_EDGE_MARGIN = space.sheet;

const TITLE_GAP = space.slot;

const BAR_ITEM_SPAN = BAR_EDGE_MARGIN + sizes.target + TITLE_GAP;

function renderChatTitle(props: { children: string }) {
  return <ChatTitle {...props} />;
}

function ChatTitle({ children: title }: { children: string }) {
  const windowWidth = useWindowDimensions().width;
  const pane = use(PaneWidth) ?? windowWidth;
  const maxWidth = pane - 2 * BAR_ITEM_SPAN - 2 * GLASS_TITLE_INSET;

  if (title === "") return null;

  return (
    <GlassTitle>
      <html.span role="heading" style={[textStyles.title, styles.title(maxWidth)]}>
        {title}
      </html.span>
    </GlassTitle>
  );
}

const styles = css.create({
  title: (maxWidth: number) => ({ maxWidth, lineClamp: 1, textAlign: "center" }),
});
