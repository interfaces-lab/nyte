import { Keyboard } from "react-native";
import { router } from "expo-router";
import { Stack } from "expo-router/stack";
import { openOnMacMenuAction, useOpenOnMac } from "../remote/open-on-mac.tsx";
import { haptic } from "../ui/haptics.ts";
import { pushMenuAction } from "../ui/navigation-menu.tsx";
import { toast } from "../ui/toast.tsx";
import { useActiveChat } from "./active-chat.tsx";

/** The chat's native header: its plain title, the system back button, and the ··· menu. */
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
      <Stack.Screen options={{ title: active.title }} />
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
