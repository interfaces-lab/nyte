import { useState } from "react";
import { StyleSheet } from "react-native";
import { Stack } from "expo-router/stack";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { css, html } from "react-strict-dom";
import { NewAgentScreen } from "../composer/new-agent-screen.tsx";
import { useProjects } from "../composer/projects.ts";
import { useHost, useHostStatus } from "../computers/host-context.tsx";
import { space, textStyles } from "../ui/theme.ts";
import { HostMenu } from "./host-menu.tsx";
import { useInboxActions } from "./inbox-actions.ts";

/**
 * The Home tab: a greeting over New Agent's composer, which sits just above the tab bar, so a new
 * chat starts where the app opens rather than on a page pushed over it. Its own safe area counts
 * the tab bar, which the composer then stays clear of and rides the keyboard over.
 */
export function HomeScreen() {
  return (
    <SafeAreaProvider style={frame.fill}>
      <HomeToolbar />
      <NewAgentScreen place="tab" idle={<Greeting />} />
    </SafeAreaProvider>
  );
}

function HomeToolbar() {
  const { status, copy } = useHostStatus();
  const folders = useProjects();

  const actions = useInboxActions({
    folders,
    openPalette: () => undefined,
    chooseProject: () => undefined,
  });

  return (
    <Stack.Toolbar placement="left">
      <Stack.Toolbar.View>
        <HostMenu status={status} copy={copy} actions={actions} />
      </Stack.Toolbar.View>
    </Stack.Toolbar>
  );
}

function Greeting() {
  const [hour] = useState(() => new Date().getHours());
  const host = useHost().host.name;
  const part = hour < 5 || hour >= 18 ? "evening" : hour < 12 ? "morning" : "afternoon";

  return (
    <html.div style={styles.greeting}>
      <html.h1 style={[textStyles.sheetTitle, styles.title]}>{`Good ${part}`}</html.h1>
      <html.p style={[textStyles.meta, styles.title]}>{`New agent on ${host}`}</html.p>
    </html.div>
  );
}

const frame = StyleSheet.create({ fill: { flex: 1 } });

const styles = css.create({
  greeting: {
    display: "flex",
    flexDirection: "column",
    flexGrow: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: space.tight,
    paddingBottom: space.empty * 2,
  },
  title: { margin: 0, textAlign: "center" },
});
