import "./runtime.ts";
import { useState } from "react";
import { AppState, StatusBar, StyleSheet, useColorScheme } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { focusManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DarkTheme, DefaultTheme, ThemeProvider } from "expo-router/react-navigation";
import { Stack } from "expo-router/stack";
import { css, html } from "react-strict-dom";
import { ConnectScreen } from "../computers/connect-screen.tsx";
import { HostProvider, useHostConnection } from "../computers/host-context.tsx";
import type { HostSession } from "../computers/host-context.tsx";
import { useAppliedAppearance } from "../settings/preferences.ts";
import { tokens, typeScale, useTheme } from "../ui/theme.ts";
import { Toaster } from "../ui/toast.tsx";
import { WaitingAlert } from "../ui/waiting-alert.tsx";
import { DevelopmentMenu } from "../development/development-menu.ts";
import { HostSurfaces } from "../activity/host-surfaces.tsx";
import { PendingInbox } from "../inbox/pending-inbox.tsx";

export const unstable_settings = { anchor: "index" };

function listenForAppFocus(handleFocus: (focused: boolean) => void) {
  const subscription = AppState.addEventListener("change", (state) =>
    handleFocus(state === "active"),
  );

  return () => subscription.remove();
}

focusManager.setEventListener(listenForAppFocus);

export default function RootLayout() {
  useAppliedAppearance();
  const [queryClient] = useState(() => new QueryClient());

  return (
    <QueryClientProvider client={queryClient}>
      <Gate />
    </QueryClientProvider>
  );
}

function Gate() {
  const theme = useTheme();
  const dark = useColorScheme() === "dark";
  const { host, hosts, disconnect, switchTo } = useHostConnection();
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
              <DevelopmentMenu client={host.kind === "connected" ? host.client : undefined} />
            ) : null}
            <StatusBar barStyle={dark ? "light-content" : "dark-content"} />
            {host.kind === "loading" ? (
              <html.div style={styles.root} />
            ) : host.kind === "setup" ? (
              <html.div style={styles.root}>
                <ConnectScreen notice={host.notice} recovery={undefined} />
              </html.div>
            ) : host.kind === "recovery" ? (
              <html.div style={styles.root}>
                <ConnectScreen notice={undefined} recovery={host.recovery} />
              </html.div>
            ) : host.kind === "pending" ? (
              <PendingInbox key={host.pending.connection.url} host={host.pending} />
            ) : (
              <Connected
                key={host.key}
                session={{
                  client: host.client,
                  connection: host.connection,
                  hosts,
                  scope: host.scope,
                  disconnect,
                  switchTo,
                }}
              />
            )}
            <Toaster />
          </ThemeProvider>
        </KeyboardProvider>
      </GestureHandlerRootView>
    </SafeAreaProvider>
  );
}

function Connected({ session }: { session: HostSession }) {
  const theme = useTheme();
  const [queryClient] = useState(() => new QueryClient());

  return (
    <QueryClientProvider client={queryClient}>
      <HostProvider session={session}>
        <HostSurfaces />
        <Stack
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
          <Stack.Screen name="new" />
          <Stack.Screen
            name="settings"
            options={{
              presentation: "formSheet",
              sheetAllowedDetents: [1],
              sheetGrabberVisible: true,
              headerShown: false,
              contentStyle: { backgroundColor: theme.groupedSheet },
            }}
          />
          <Stack.Screen name="chat/[id]" options={{ headerBackVisible: true }} />
          <Stack.Screen
            name="chat/[id]/activity"
            options={{
              presentation: "formSheet",
              sheetAllowedDetents: [1],
              sheetGrabberVisible: true,
              headerShown: false,
              contentStyle: { backgroundColor: theme.elevated },
            }}
          />
          <Stack.Screen
            name="canvas/[id]"
            options={{ presentation: "fullScreenModal", headerShown: false }}
          />
          <Stack.Screen name="changes/[id]" />
          <Stack.Screen name="review/[id]" />
          <Stack.Screen
            name="annotate"
            options={{ presentation: "fullScreenModal", headerShown: false }}
          />
        </Stack>
        <WaitingAlert />
      </HostProvider>
    </QueryClientProvider>
  );
}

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
