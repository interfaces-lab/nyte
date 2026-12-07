import { Stack } from "expo-router/stack";
import { stackScreenOptions } from "../ui/stack-options.ts";
import { useTheme } from "../ui/theme.ts";

/**
 * The stack inside each tab. A chat pushes here, inside the tab it was opened from, so the tab bar
 * stays where it is: it is part of the layout, not something a chat covers. The chat's work opens
 * as a sheet over it.
 */
export function InboxTabStack() {
  const theme = useTheme();

  return (
    <Stack screenOptions={stackScreenOptions(theme)}>
      <Stack.Screen
        name="chat/[id]"
        options={({ route }) => ({
          headerBackVisible: true,
          animation:
            route.params !== undefined && "from" in route.params && route.params.from === "new"
              ? "none"
              : "default",
        })}
      />
      <Stack.Screen
        name="chat/[id]/run"
        options={{
          presentation: "formSheet",
          sheetAllowedDetents: [0.5, 1],
          sheetGrabberVisible: true,
          headerShown: true,
          contentStyle: { backgroundColor: theme.elevated },
        }}
      />
    </Stack>
  );
}
