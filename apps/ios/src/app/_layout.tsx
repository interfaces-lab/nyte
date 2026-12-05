import "./runtime.ts";
import { useState } from "react";
import { AppState, StatusBar, StyleSheet, useColorScheme } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { KeyboardProvider } from "react-native-keyboard-controller";
import {
  focusManager,
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { DarkTheme, DefaultTheme, ThemeProvider } from "expo-router/react-navigation";
import { Stack } from "expo-router/stack";
import { css, html } from "react-strict-dom";
import { HostProvider, useActiveHost } from "../computers/host-context.tsx";
import type { ActiveHostState, HostRuntime } from "../computers/host-runtime.ts";
import type { SavedHost } from "../computers/connection.ts";
import { network } from "../computers/network.ts";
import { useAppliedAppearance } from "../settings/preferences.ts";
import { themes, tokens, useTheme, typeScale } from "../ui/theme.ts";
import type { Theme } from "../ui/theme.ts";
import { Toaster } from "../ui/toast.tsx";
import { WaitingAlert } from "../inbox/waiting-alert.tsx";
import { DevelopmentMenu } from "../development/development-menu.ts";
import { HostSurfaces } from "../activity/host-surfaces.tsx";
import {
  workspaceRouter,
  workspaceScreenLayout,
  workspaceStackLayout,
} from "../workspace/workspace.tsx";

export const unstable_settings = { anchor: "index" };

focusManager.setEventListener((handleFocus) => {
  const subscription = AppState.addEventListener("change", (state) =>
    handleFocus(state === "active"),
  );

  return () => subscription.remove();
});

onlineManager.setEventListener((setOnline) =>
  network.subscribe(() => setOnline(network.snapshot().kind === "online")),
);

/**
 * Startup, providers and the gate. The gate asks only whether a host is saved: with one, the app
 * draws at once from what it saved and the host's client dials in the background. Whether the
 * host answers is status, never a reason to leave the app.
 */
export default function RootLayout() {
  useAppliedAppearance();
  const theme = useTheme();
  const dark = useColorScheme() === "dark";
  const active = useActiveHost();
  const base = dark ? DarkTheme : DefaultTheme;

  const navigationTheme = {
    ...base,
    colors: {
      ...base.colors,
      background: theme.paper,
      card: theme.paper,
      text: theme.label,
      primary: theme.label,
      border: theme.divider,
    },
  };

  return (
    <SafeAreaProvider>
      <GestureHandlerRootView style={layoutRoot.fill}>
        <KeyboardProvider>
          <ThemeProvider value={navigationTheme}>
            {__DEV__ ? (
              <DevelopmentMenu
                client={active.kind === "ready" ? active.runtime.client : undefined}
              />
            ) : null}
            <StatusBar barStyle={dark ? "light-content" : "dark-content"} />
            <Gate active={active} />
            <Toaster />
          </ThemeProvider>
        </KeyboardProvider>
      </GestureHandlerRootView>
    </SafeAreaProvider>
  );
}

function Gate({ active }: { active: ActiveHostState }) {
  switch (active.kind) {
    case "loading":
      return <html.div style={styles.root} />;
    case "pairing":
      return <PairingStack />;
    case "ready":
      return (
        <HostTree key={active.runtime.host.id} runtime={active.runtime} hosts={active.hosts} />
      );
    default: {
      const exhaustive: never = active;

      return exhaustive;
    }
  }
}

function HostTree({ runtime, hosts }: { runtime: HostRuntime; hosts: readonly SavedHost[] }) {
  const theme = useTheme();
  const [queryClient] = useState(() => new QueryClient());

  return (
    <QueryClientProvider client={queryClient}>
      <HostProvider runtime={runtime} hosts={hosts}>
        <HostSurfaces />
        <Stack
          layout={workspaceStackLayout}
          screenLayout={workspaceScreenLayout}
          UNSTABLE_router={workspaceRouter}
          screenOptions={{
            title: "",
            headerTransparent: true,
            scrollEdgeEffects: { top: "soft", bottom: "soft" },
            headerShadowVisible: false,
            headerLargeTitle: false,
            headerLargeTitleShadowVisible: false,
            headerBackButtonDisplayMode: "minimal",
            headerTintColor: theme.label,
            headerTitleStyle: {
              color: theme.label,
              fontSize: typeScale.title.fontSize,
              fontWeight: "600",
            },
            headerStyle: { backgroundColor: "transparent" },
            contentStyle: { backgroundColor: theme.paper },
          }}
        >
          <Stack.Screen name="index" />
          <Stack.Screen name="new" options={{ title: "New Agent" }} />
          <Stack.Screen name="settings" options={formSheet(theme, [1])} />
          <Stack.Screen name="model" options={formSheet(theme, [0.5, 1])} />
          <Stack.Screen name="connection" options={formSheet(theme, [0.5, 1])} />
          <Stack.Screen name="connect" options={formSheet(theme, [1])} />
          <Stack.Screen name="hosts/[id]" options={formSheet(theme, [0.5, 1])} />
          <Stack.Screen name="scan" options={SCANNER} />
          <Stack.Protected guard={false} redirectTo="/">
            <Stack.Screen name="welcome" />
          </Stack.Protected>
          <Stack.Screen name="chat/[id]" options={{ headerBackVisible: true }} />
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
          <Stack.Screen name="canvas/[id]" options={{ presentation: "fullScreenModal" }} />
          <Stack.Screen name="changes/[id]" options={{ title: "Changed Files" }} />
          <Stack.Screen
            name="annotate"
            options={{
              presentation: "fullScreenModal",
              title: "Markup",
              headerTintColor: themes.dark.label,
              headerTitleStyle: { color: themes.dark.label },
              contentStyle: { backgroundColor: themes.dark.paper },
            }}
          />
        </Stack>
        <WaitingAlert />
      </HostProvider>
    </QueryClientProvider>
  );
}

// WARNING: PairingStack must guard every route that needs a host, or a link opens it with none saved.
function PairingStack() {
  const theme = useTheme();

  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.paper } }}>
      <Stack.Screen name="welcome" />
      <Stack.Screen name="connect" options={formSheet(theme, [1])} />
      <Stack.Screen name="scan" options={SCANNER} />
      <Stack.Protected guard={false} redirectTo="/welcome">
        <Stack.Screen name="index" />
        <Stack.Screen name="new" />
        <Stack.Screen name="settings" />
        <Stack.Screen name="model" />
        <Stack.Screen name="connection" />
        <Stack.Screen name="hosts/[id]" />
        <Stack.Screen name="chat/[id]" />
        <Stack.Screen name="chat/[id]/run" />
        <Stack.Screen name="canvas/[id]" />
        <Stack.Screen name="changes/[id]" />
        <Stack.Screen name="annotate" />
        <Stack.Screen name="host/[host]/index" />
        <Stack.Screen name="host/[host]/[...rest]" />
      </Stack.Protected>
    </Stack>
  );
}

function formSheet(theme: Theme, detents: number[]) {
  return {
    presentation: "formSheet",
    sheetAllowedDetents: detents,
    sheetGrabberVisible: true,
    headerShown: false,
    contentStyle: { backgroundColor: theme.groupedSheet },
  } as const;
}

const SCANNER = { presentation: "fullScreenModal", headerShown: false } as const;

const layoutRoot = StyleSheet.create({
  fill: { flex: 1 },
});

const styles = css.create({
  root: {
    display: "flex",
    flexDirection: "column",
    width: "100%",
    height: "100%",
    backgroundColor: tokens.paper,
  },
});
