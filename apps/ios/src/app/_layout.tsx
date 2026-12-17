import "../runtime/polyfills.ts";
import { useState } from "react";
import { AppState, ScrollView, StatusBar, StyleSheet, useColorScheme } from "react-native";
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
import { HostProvider, retryHostRestore, useActiveHost } from "../computers/host-context.tsx";
import { ServerFeedsProvider } from "../inbox/server-feeds.tsx";
import type { ActiveHostState, HostRuntime } from "../computers/host-context.tsx";
import type { SavedHost } from "../computers/connection.ts";
import { network } from "../computers/network.ts";
import { useAppliedAppearance } from "../settings/preferences.ts";
import { KeyboardMetricsProvider } from "../ui/keyboard.tsx";
import { stackScreenOptions } from "../ui/stack-options.ts";
import { themes, tokens, useTheme } from "../ui/theme.ts";
import type { Theme } from "../ui/theme.ts";
import { Unavailable } from "../ui/unavailable.tsx";
import { Toaster } from "../ui/toast.tsx";
import { WaitingAlert } from "../inbox/waiting-alert.tsx";
import { DevelopmentMenu } from "../development/development-menu.ts";
import { HostSurfaces } from "../activity/host-surfaces.tsx";

export const unstable_settings = { anchor: "(inbox)" };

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
 * Startup, providers and the gate. The gate asks only whether a server is paired: with one, the
 * app draws at once from what it saved and its connection dials in the background. Whether the
 * server answers is status, never a reason to leave the app.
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
          <KeyboardMetricsProvider>
            <ThemeProvider value={navigationTheme}>
              {__DEV__ ? (
                <DevelopmentMenu
                  connection={active.kind === "ready" ? active.runtime.connection : undefined}
                />
              ) : null}
              <StatusBar barStyle={dark ? "light-content" : "dark-content"} />
              <Gate active={active} />
              <Toaster />
            </ThemeProvider>
          </KeyboardMetricsProvider>
        </KeyboardProvider>
      </GestureHandlerRootView>
    </SafeAreaProvider>
  );
}

function Gate({ active }: { active: ActiveHostState }) {
  switch (active.kind) {
    case "loading":
      return <html.div style={styles.root} />;
    case "unavailable":
      return (
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={layoutRoot.recovery}
        >
          <Unavailable
            title="Can’t open saved connections"
            description="Make sure your device is unlocked, then try again."
            systemImage="exclamationmark.circle"
            actions={[{ label: "Try Again", onPress: () => void retryHostRestore() }]}
          />
        </ScrollView>
      );
    case "pairing":
      return <PairingStack />;
    case "ready":
      return (
        <HostTree
          key={`${active.runtime.host.id}:${String(active.runtime.epoch)}`}
          runtime={active.runtime}
          hosts={active.hosts}
        />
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
        <ServerFeedsProvider>
          <HostSurfaces />
          <Stack screenOptions={stackScreenOptions(theme)}>
            <Stack.Screen name="(inbox)" options={{ headerShown: false, gestureEnabled: false }} />
            <Stack.Screen name="new" options={{ title: "New Agent" }} />
            <Stack.Screen name="settings" options={formSheet(theme, [1])} />
            <Stack.Screen
              name="model"
              options={{
                ...formSheet(theme, [0.5, 1]),
                headerShown: true,
                contentStyle: { backgroundColor: theme.elevated },
              }}
            />
            <Stack.Screen name="connection" options={formSheet(theme, [0.4, 1])} />
            <Stack.Screen name="connect" options={formSheet(theme, [1])} />
            <Stack.Screen name="pair" options={formSheet(theme, [0.4, 1])} />
            <Stack.Screen name="hosts/[id]" options={formSheet(theme, [0.33, 1])} />
            <Stack.Screen name="scan" options={SCANNER} />
            <Stack.Protected guard={false} redirectTo="/">
              <Stack.Screen name="welcome" />
            </Stack.Protected>
            <Stack.Screen
              name="canvas/[id]"
              options={{ presentation: "fullScreenModal", gestureEnabled: true }}
            />
            <Stack.Screen name="changes/[id]" options={{ title: "Changed Files" }} />
            <Stack.Screen name="terminals" options={{ title: "Terminals" }} />
            <Stack.Screen name="terminal/[id]" options={{ title: "Terminal" }} />
            <Stack.Screen
              name="annotate"
              options={{
                presentation: "fullScreenModal",
                gestureEnabled: true,
                title: "Markup",
                headerTintColor: themes.dark.label,
                headerTitleStyle: { color: themes.dark.label },
                contentStyle: { backgroundColor: themes.dark.paper },
              }}
            />
          </Stack>

          <WaitingAlert />
        </ServerFeedsProvider>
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
      <Stack.Screen name="pair" options={formSheet(theme, [0.4, 1])} />
      <Stack.Screen name="scan" options={SCANNER} />
      <Stack.Protected guard={false} redirectTo="/welcome">
        <Stack.Screen name="(inbox)" />
        <Stack.Screen name="new" />
        <Stack.Screen name="settings" />
        <Stack.Screen name="model" />
        <Stack.Screen name="connection" />
        <Stack.Screen name="hosts/[id]" />
        <Stack.Screen name="canvas/[id]" />
        <Stack.Screen name="changes/[id]" />
        <Stack.Screen name="terminals" />
        <Stack.Screen name="terminal/[id]" />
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
    gestureEnabled: true,
    sheetAllowedDetents: detents,
    sheetGrabberVisible: true,
    headerShown: false,
    contentStyle: { backgroundColor: theme.groupedSheet },
  } as const;
}

const SCANNER = {
  presentation: "fullScreenModal",
  headerShown: false,
  gestureEnabled: true,
} as const;

const layoutRoot = StyleSheet.create({
  recovery: { flexGrow: 1, justifyContent: "center" },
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
