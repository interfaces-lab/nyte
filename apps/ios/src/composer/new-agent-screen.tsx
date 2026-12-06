import type { ReactNode } from "react";
import { View } from "react-native";
import { router, useIsFocused } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { css, html } from "react-strict-dom";
import { useHost } from "../computers/host-context.tsx";
import { useKeyCommand } from "../ui/key-commands.ts";
import { DockColumn } from "../ui/layout.tsx";
import { Loader } from "../ui/loader.tsx";
import { useTheme, tokens, space, iconSizes, textStyles } from "../ui/theme.ts";
import { Unavailable } from "../ui/unavailable.tsx";
import { useIsDetailRoot } from "../workspace/pane.ts";
import { Composer } from "./composer.tsx";
import { useProjects } from "./projects.ts";
import type { Projects } from "./projects.ts";
import { NewAgentOptions, useStartOptions } from "./start-options.tsx";

/**
 * New Agent: the composer, with the project, model and thinking on its controls line. As a `page`
 * it is pushed and its chat takes its place; as the Home `tab` its composer sits above the tab bar,
 * `idle` fills the screen above it, and its chat opens over it.
 */
export function NewAgentScreen({
  place,
  idle,
}: {
  place: "page" | "tab";
  /** What the screen shows above the composer while there is a project to start in. */
  idle?: ReactNode;
}) {
  const headerHeight = useHeaderHeight();
  const bottomInset = useSafeAreaInsets().bottom;
  const projects = useProjects();
  const start = useStartOptions();
  const focused = useIsFocused();
  const detailRoot = useIsDetailRoot();

  useKeyCommand(
    "back",
    place === "page" && focused && !detailRoot ? () => router.back() : undefined,
  );

  return (
    <html.div style={styles.screen}>
      <View style={[sheet.body, { paddingTop: headerHeight }]}>
        <ProjectsState projects={projects} idle={idle} />
      </View>
      <KeyboardStickyView style={sheet.dock} offset={{ opened: bottomInset }}>
        <DockColumn>
          <Composer
            target={{
              kind: "new",
              opens: place === "page" ? "replace" : "push",
              projects,
              model: start.model?.ref,
              thinking: start.thinking,
            }}
            placeholder="What should it do?"
            options={<NewAgentOptions projects={projects} start={start} />}
          />
        </DockColumn>
      </KeyboardStickyView>
    </html.div>
  );
}

function ProjectsState({ projects, idle }: { projects: Projects; idle: ReactNode }) {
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

      return idle ?? null;
    default: {
      const exhaustive: never = projects;

      return exhaustive;
    }
  }
}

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
