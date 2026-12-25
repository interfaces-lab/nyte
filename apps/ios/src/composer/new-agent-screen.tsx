import type { ReactNode } from "react";
import { router, useIsFocused } from "expo-router";
import { css, html } from "react-strict-dom";
import { useHost, useHostPresentation } from "../computers/host-context.tsx";
import { awaitingHost } from "../computers/host-status.ts";
import { OfflineEmptyState } from "../ui/offline-empty-state.tsx";
import { useKeyCommand } from "../ui/key-commands.ts";
import { Screen } from "../ui/layout.tsx";
import { Loader } from "../ui/loader.tsx";
import { useTheme, space, iconSizes } from "../ui/theme.ts";
import { Unavailable } from "../ui/unavailable.tsx";
import { INITIAL_DOCK_HEIGHT } from "./composer-geometry.ts";
import { Composer } from "./composer.tsx";
import { useProjects } from "../inbox/server-feeds.tsx";
import type { Projects } from "./projects.ts";
import { useModels } from "./remote-models.ts";
import { NewAgentOptions } from "./start-options.tsx";
import { Text } from "@nyte-ai/ui/text";

export function NewAgentScreen() {
  const projects = useProjects();
  const focused = useIsFocused();

  useKeyCommand("back", focused ? () => router.back() : undefined);

  return (
    <Screen
      top="inset"
      centered
      readingColumn
      dock={<NewAgentComposer projects={projects} shortcutsEnabled={focused} />}
      dockKeyboard
      dockKeyboardEnabled={focused}
      dockColumn
      initialDockHeight={INITIAL_DOCK_HEIGHT}
    >
      <NewAgentState projects={projects} idle={null} />
    </Screen>
  );
}

export function ComposerTab({ children }: { children: ReactNode }) {
  const projects = useProjects();
  const focused = useIsFocused();

  return (
    <Screen
      top="under-header"
      background="transparent"
      page="grouped"
      dock={<NewAgentComposer projects={projects} shortcutsEnabled={focused} />}
      dockKeyboard
      dockKeyboardEnabled={focused}
      dockColumn
      initialDockHeight={INITIAL_DOCK_HEIGHT}
    >
      {children}
    </Screen>
  );
}

function NewAgentComposer({
  projects,
  shortcutsEnabled = true,
}: {
  projects: Projects;
  shortcutsEnabled?: boolean;
}) {
  const models = useModels();
  const defaults = models.kind === "ready" ? models.defaults : undefined;

  return (
    <Composer
      target={{ kind: "new", projects, defaults }}
      placeholder="Ask an agent…"
      options={<NewAgentOptions projects={projects} />}
      shortcutsEnabled={shortcutsEnabled}
    />
  );
}

export function NewAgentState({ projects, idle }: { projects: Projects; idle: ReactNode }) {
  const theme = useTheme();
  const host = useHost().host.name;
  const lost = useHostPresentation((shown) => !awaitingHost(shown.status));
  if (lost && (projects.kind !== "ready" || projects.all.length === 0)) {
    return <OfflineEmptyState resource="folders" />;
  }

  switch (projects.kind) {
    case "loading":
      return (
        <html.div style={styles.loading} role="status">
          <Loader size={iconSizes.status} color={theme.secondaryLabel} />
          <Text size="base" tone="secondary" tabular>
            Loading folders…
          </Text>
        </html.div>
      );
    case "failed":
      return (
        <Unavailable
          title="Couldn't load folders"
          description={projects.message}
          systemImage="exclamationmark.triangle"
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
