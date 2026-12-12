import type { ReactNode } from "react";
import { router, useIsFocused } from "expo-router";
import { css, html } from "react-strict-dom";
import { useHost, useHostStatus } from "../computers/host-context.tsx";
import { OfflineEmptyState } from "../ui/offline-empty-state.tsx";
import { useKeyCommand } from "../ui/key-commands.ts";
import { Screen } from "../ui/layout.tsx";
import { Loader } from "../ui/loader.tsx";
import { useTheme, space, iconSizes, textStyles } from "../ui/theme.ts";
import { Unavailable } from "../ui/unavailable.tsx";
import { useIsDetailRoot } from "../workspace/pane.ts";
import { INITIAL_DOCK_HEIGHT } from "./composer-geometry.ts";
import { Composer } from "./composer.tsx";
import { useProjects } from "./projects.ts";
import type { Projects } from "./projects.ts";
import type { NewTarget } from "./composer-target.ts";
import { NewAgentOptions, useStartOptions } from "./start-options.tsx";

/**
 * New Agent as a pushed page: the composer, with project and model choices while composing. Its
 * chat opens in its place. Home and Chats dock the same composer with `ComposerTab`.
 */
export function NewAgentScreen() {
  const projects = useProjects();
  const focused = useIsFocused();
  const detailRoot = useIsDetailRoot();

  useKeyCommand("back", focused && !detailRoot ? () => router.back() : undefined);

  return (
    <Screen
      top="inset"
      centered
      readingColumn
      dock={<NewAgentComposer projects={projects} opens="replace" shortcutsEnabled={focused} />}
      dockKeyboard
      dockKeyboardEnabled={focused}
      dockColumn
      initialDockHeight={INITIAL_DOCK_HEIGHT}
    >
      <NewAgentState projects={projects} idle={null} />
    </Screen>
  );
}

/**
 * A section's page with New Agent's composer docked just above the tray. `<Screen>` owns the
 * clamped `KeyboardDock` and reports the measured dock height to `{children}` through `DockHeight`
 * without re-rendering the dock wrapper during keyboard animations.
 */
export function ComposerTab({ children }: { children: ReactNode }) {
  const projects = useProjects();
  const focused = useIsFocused();

  return (
    <Screen
      top="under-header"
      background="transparent"
      dock={<NewAgentComposer projects={projects} opens="push" shortcutsEnabled={focused} />}
      dockKeyboard
      dockKeyboardEnabled={focused}
      dockColumn
      initialDockHeight={INITIAL_DOCK_HEIGHT}
    >
      {children}
    </Screen>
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
  const { copy } = useHostStatus();
  if (copy.shown && (projects.kind !== "ready" || projects.all.length === 0)) {
    return <OfflineEmptyState resource="folders" />;
  }

  switch (projects.kind) {
    case "loading":
      return (
        <html.div style={styles.loading} role="status">
          <Loader size={iconSizes.status} color={theme.secondaryLabel} />
          <html.span style={textStyles.meta}>Loading folders…</html.span>
        </html.div>
      );
    case "failed":
      return (
        <Unavailable
          title="Couldn't load folders"
          description={projects.message}
          systemImage="exclamationmark.triangle"
          actions={[{ label: "Retry", prominent: true, onPress: projects.retry }]}
        />
      );
    case "ready":
      if (projects.available.length === 0) {
        return (
          <Unavailable
            title={`No folders on ${host}`}
            description="Add a folder in Nyte on your Mac, then start an agent here."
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

const styles = css.create({
  loading: {
    display: "flex",
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: space.glyphLabel,
  },
});
