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
import { useTheme, spacing, tokens } from "../ui/theme.ts";
import { Toaster } from "../ui/toast.tsx";
import { DevelopmentMenu } from "../development/development-menu.ts";
import { Loader } from "../ui/loader.tsx";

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
      background: theme.background,
      card: theme.background,
      text: theme.foreground,
      primary: theme.foreground,
      border: theme.border,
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
              <html.div style={[styles.root, styles.centered]}>
                <Loader size={20} color={theme.muted} />
              </html.div>
            ) : host.kind === "setup" ? (
              <html.div style={styles.root}>
                <ConnectScreen notice={host.notice} recovery={undefined} />
              </html.div>
            ) : host.kind === "recovery" ? (
              <html.div style={styles.root}>
                <ConnectScreen notice={undefined} recovery={host.recovery} />
              </html.div>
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
        <Stack
          screenOptions={{
            headerTransparent: true,
            scrollEdgeEffects: { top: "soft", bottom: "soft" },
            headerShadowVisible: false,
            headerLargeTitleShadowVisible: false,
            headerBackButtonDisplayMode: "minimal",
            headerTintColor: theme.foreground,
            headerTitleStyle: {
              color: theme.foreground,
            },
            headerLargeTitleStyle: {
              color: theme.foreground,
            },
            headerStyle: { backgroundColor: "transparent" },
            headerLargeStyle: { backgroundColor: "transparent" },
            contentStyle: { backgroundColor: theme.background },
          }}
        >
          <Stack.Screen
            name="index"
            options={{ title: "", contentStyle: { backgroundColor: theme.grouped } }}
          />
          <Stack.Screen
            name="new"
            options={{ title: "", contentStyle: { backgroundColor: theme.canvas } }}
          />
          <Stack.Screen
            name="settings"
            options={{
              title: "Settings",
              presentation: "modal",
              contentStyle: { backgroundColor: theme.grouped },
            }}
          />
          <Stack.Screen
            name="chat/[id]"
            options={{
              title: "",
              contentStyle: { backgroundColor: theme.canvas },
            }}
          />
          <Stack.Screen
            name="canvas/[id]"
            options={{
              title: "",
              headerTransparent: false,
              headerStyle: { backgroundColor: theme.canvas },
              contentStyle: { backgroundColor: theme.canvas },
            }}
          />
          <Stack.Screen
            name="changes/[id]"
            options={{
              title: "Changed Files",
              headerTransparent: false,
              headerStyle: { backgroundColor: theme.background },
            }}
          />
          <Stack.Screen name="review/[id]" options={{ title: "" }} />
          <Stack.Screen
            name="annotate"
            options={{ presentation: "fullScreenModal", headerShown: false }}
          />
        </Stack>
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
    backgroundColor: tokens.background,
  },
  centered: {
    display: "flex",
    flexDirection: "column",
    justifyContent: "center",
    alignItems: "center",
    gap: spacing.lg,
    padding: spacing.xl,
  },
});
