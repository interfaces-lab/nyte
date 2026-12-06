import { Stack } from "expo-router/stack";
import { stackScreenOptions } from "../ui/stack-options.ts";
import { useTheme } from "../ui/theme.ts";

/**
 * The stack inside one Inbox tab, which gives the tab its own native bar for the host chip, the
 * project filter, New Agent and, on Search, the search field. Chats and sheets open on the root
 * stack, over the tabs.
 */
export function InboxTabStack() {
  const theme = useTheme();

  return <Stack screenOptions={stackScreenOptions(theme)} />;
}
