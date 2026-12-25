import type { ComponentProps } from "react";
import { Stack } from "expo-router/stack";
import { stackScreenOptions } from "../ui/stack-options.ts";
import { CHATS_ROUTE } from "./inbox-navigation.ts";
import { twoLevelTabRouter } from "./inbox-stack-policy.tsx";
import { LayoutModalBoundary } from "../ui/layout.tsx";
import { useTheme } from "../ui/theme.ts";

export function InboxTabStack() {
  const theme = useTheme();

  return (
    <Stack
      screenOptions={({ route }) => ({
        ...stackScreenOptions(theme),
        gestureEnabled: route.name !== CHATS_ROUTE,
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
          contentStyle: { backgroundColor: theme.groupedPage },
        }}
      />
    </Stack>
  );
}

const tabScreenLayout: NonNullable<ComponentProps<typeof Stack>["screenLayout"]> = ({
  options,
  children,
}) =>
  options.presentation === undefined || options.presentation === "card" ? (
    children
  ) : (
    <LayoutModalBoundary>{children}</LayoutModalBoundary>
  );
