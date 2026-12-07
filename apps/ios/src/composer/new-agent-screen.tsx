import { useState } from "react";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { router, useIsFocused } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { css, html } from "react-strict-dom";
import { useHost } from "../computers/host-context.tsx";
import { useKeyCommand } from "../ui/key-commands.ts";
import { DockColumn, DockHeight } from "../ui/layout.tsx";
import { Loader } from "../ui/loader.tsx";
import { useTheme, tokens, space, iconSizes, textStyles } from "../ui/theme.ts";
import { Unavailable } from "../ui/unavailable.tsx";
import { useIsDetailRoot } from "../workspace/pane.ts";
import { Composer } from "./composer.tsx";
import { useProjects } from "./projects.ts";
import type { Projects } from "./projects.ts";
import type { NewTarget } from "./composer-target.ts";
import { NewAgentOptions, useStartOptions } from "./start-options.tsx";

/**
 * New Agent as a pushed page: the composer, with the project, model and thinking on its controls
 * line. Its chat opens in its place. Home and Chats dock the same composer with `ComposerTab`.
 */
export function NewAgentScreen() {
  const headerHeight = useHeaderHeight();
  const bottomInset = useSafeAreaInsets().bottom;
  const projects = useProjects();
  const focused = useIsFocused();
  const detailRoot = useIsDetailRoot();

  useKeyCommand("back", focused && !detailRoot ? () => router.back() : undefined);

  return (
    <html.div style={styles.screen}>
      <View style={[sheet.body, { paddingTop: headerHeight }]}>
        <NewAgentState projects={projects} idle={null} />
      </View>
      <KeyboardStickyView style={sheet.dock} offset={{ opened: bottomInset }}>
        <DockColumn>
          <NewAgentComposer projects={projects} opens="replace" />
        </DockColumn>
      </KeyboardStickyView>
    </html.div>
  );
}

/**
 * A section's page with New Agent's composer docked just above the tray. The safe area there
 * already ends above the tray, so the composer stays clear of it and rides the keyboard over it; a
 * chat it starts pushes inside the section. The page under it reads the composer's height from
 * `DockHeight`.
 */
export function ComposerTab({ children }: { children: ReactNode }) {
  const bottomInset = useSafeAreaInsets().bottom;
  const projects = useProjects();
  const focused = useIsFocused();
  const [height, setHeight] = useState(0);

  return (
    <View style={frame.fill}>
      <DockHeight value={height}>{children}</DockHeight>
      <KeyboardStickyView style={sheet.dock} offset={{ opened: bottomInset }}>
        <View onLayout={(event) => setHeight(event.nativeEvent.layout.height)}>
          <DockColumn>
            <NewAgentComposer projects={projects} opens="push" shortcutsEnabled={focused} />
          </DockColumn>
        </View>
      </KeyboardStickyView>
    </View>
  );
}

/** New Agent's composer, for the chosen project with the host's default model and thinking. */
export function NewAgentComposer({
  projects,
  opens,
  shortcutsEnabled = true,
}: {
  projects: Projects;
  opens: NewTarget["opens"];
  shortcutsEnabled?: boolean;
}) {
  const start = useStartOptions();

  return (
    <Composer
      target={{
        kind: "new",
        opens,
        projects,
        model: start.model?.ref,
        thinking: start.thinking,
      }}
      placeholder="Ask an agent…"
      options={<NewAgentOptions projects={projects} start={start} />}
      shortcutsEnabled={shortcutsEnabled}
    />
  );
}

/**
 * What New Agent shows above its composer: `idle` once there is a project to start in, else why
 * there isn't one yet.
 */
export function NewAgentState({ projects, idle }: { projects: Projects; idle: ReactNode }) {
  const theme = useTheme();
  const host = useHost().host.name;

  switch (projects.kind) {
    case "loading":
      return (
        <html.div style={styles.loading} role="status">
          <Loader size={iconSizes.status} color={theme.secondaryLabel} />
          <html.span style={textStyles.meta}>Loading projects…</html.span>
        </html.div>
      );
    case "failed":
      return (
        <Unavailable
          title="Couldn't load projects"
          description={projects.message}
          systemImage="exclamationmark.triangle"
          actions={[{ label: "Retry", prominent: true, onPress: projects.retry }]}
        />
      );
    case "ready":
      if (projects.available.length === 0) {
        return (
          <Unavailable
            title={`No projects on ${host}`}
            description="Add a project in Nyte on your Mac, then start an agent here."
            systemImage="folder.badge.plus"
          />
        );
      }

      return idle;
    default: {
      const exhaustive: never = projects;

      return exhaustive;
    }
  }
}

const frame = StyleSheet.create({ fill: { flex: 1 } });

const sheet = {
  body: { flex: 1 },
  dock: { position: "absolute", bottom: 0, width: "100%" },
} as const;

const styles = css.create({
  screen: {
    display: "flex",
    flexDirection: "column",
    width: "100%",
    height: "100%",
    backgroundColor: tokens.paper,
  },
  loading: {
    display: "flex",
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: space.glyphLabel,
  },
});
