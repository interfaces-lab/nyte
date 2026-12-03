import { Stack } from "expo-router/stack";
import { typeScale, useTheme } from "../../ui/theme.ts";

export const unstable_settings = { anchor: "index" };

export default function SettingsLayout() {
  const theme = useTheme();

  return (
    <Stack
      screenOptions={{
        headerTransparent: true,
        scrollEdgeEffects: { top: "soft", bottom: "soft" },
        headerShadowVisible: false,
        headerLargeTitle: false,
        headerBackButtonDisplayMode: "minimal",
        headerTintColor: theme.label,
        headerTitleStyle: {
          color: theme.label,
          fontSize: typeScale.title.fontSize,
          fontWeight: "600",
        },
        headerStyle: { backgroundColor: "transparent" },
        contentStyle: { backgroundColor: theme.groupedSheet },
      }}
    >
      <Stack.Screen name="index" options={{ title: "Settings" }} />
      <Stack.Screen name="hosts" options={{ title: "Hosts" }} />
      <Stack.Screen name="agents" options={{ title: "New Agents" }} />
      <Stack.Screen name="projects" options={{ title: "Projects" }} />
    </Stack>
  );
}
