import type { ComponentProps } from "react";
import { Stack } from "expo-router/stack";
import { CommandPullContent } from "./command-pull-view.tsx";
import { stackScreenOptions } from "../ui/stack-options.ts";
import { PRIMARY_TAB_ROUTES } from "./inbox-navigation.ts";
import { twoLevelTabRouter } from "./inbox-stack-policy.tsx";
import { LayoutModalBoundary } from "../ui/layout.tsx";
import { useTheme } from "../ui/theme.ts";

/**
 * The stack inside each tab. A chat pushes here, inside the tab it was opened from, so the tab bar
 * stays where it is: it is part of the layout, not something a chat covers. The chat's work opens
 * as a sheet over it.
 */
export function InboxTabStack() {
  const theme = useTheme();

  return (
    <Stack
      screenOptions={({ route }) => ({
        ...stackScreenOptions(theme),
        gestureEnabled: !PRIMARY_TAB_ROUTES.has(route.name),
      })}
      screenLayout={tabScreenLayout}
      UNSTABLE_router={twoLevelTabRouter}
    >
      <Stack.Screen name="new" options={{ title: "New Agent" }} />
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
          gestureEnabled: true,
          sheetAllowedDetents: [0.5, 1],
          sheetGrabberVisible: true,
          headerShown: true,
          contentStyle: { backgroundColor: theme.elevated },
        }}
      />
    </Stack>
  );
}

const tabScreenLayout: NonNullable<ComponentProps<typeof Stack>["screenLayout"]> = ({
  options,
  children,
}) => (
  <CommandPullContent>
    {options.presentation === undefined || options.presentation === "card" ? (
      children
    ) : (
      <LayoutModalBoundary>{children}</LayoutModalBoundary>
    )}
  </CommandPullContent>
);
