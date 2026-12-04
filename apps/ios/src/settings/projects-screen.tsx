import { router } from "expo-router";
import type { ReactNode } from "react";
import {
  Button,
  ContentUnavailableView,
  Form,
  HStack,
  Image,
  Overlay,
  ProgressView,
  Section,
  Spacer,
  Text,
  VStack,
} from "@expo/ui/swift-ui";
import {
  accessibilityHidden,
  accessibilityHint,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  truncationMode,
} from "@expo/ui/swift-ui/modifiers";
import type { WorkspaceInfo } from "@nyte-ai/sdk";
import { PROJECTS_FOOTER } from "../computers/connect-copy.ts";
import { useHost, useHostStatus } from "../computers/host-context.tsx";
import { useSecondClock } from "../computers/second-clock.ts";
import { projectName, projectPath, useProjects } from "../composer/projects.ts";
import type { Projects } from "../composer/projects.ts";
import { updatedLabel } from "../inbox/sessions.ts";
import { workspacesRecord } from "../store/records.ts";
import { sizes, space, useTheme } from "../ui/theme.ts";
import { pageModifiers } from "./setting-rows.tsx";

/**
 * Settings › Projects: the active host's projects, each starting a new agent in it. While the host
 * isn't answering it lists the saved projects and says how old they are.
 */
export function ProjectsPage() {
  const theme = useTheme();
  const { host, store } = useHost();
  const projects = useProjects();
  const status = useHostStatus().status;
  const now = useSecondClock(false);
  const listed = projects.kind === "ready" ? projects.available : [];
  const savedAt = workspacesRecord.read(store.records)?.savedAt;
  const answering = status.kind === "live" || status.kind === "syncing";
  const footer =
    answering || savedAt === undefined
      ? PROJECTS_FOOTER
      : `${PROJECTS_FOOTER} ${updatedLabel(savedAt, now)}.`;
  const placeholder = projectsPlaceholder(projects, host.name);

  function startAgentIn(project: WorkspaceInfo) {
    if (projects.kind === "ready") projects.choose(project.id);
    router.replace("/new");
  }

  return (
    <Overlay>
      <Form modifiers={pageModifiers("Projects", theme)}>
        {listed.length === 0 ? null : (
          <Section title={`Projects on ${host.name}`} footer={<Text>{footer}</Text>}>
            {listed.map((project) => (
              <ProjectRow
                key={project.id}
                project={project}
                onPress={() => startAgentIn(project)}
              />
            ))}
          </Section>
        )}
      </Form>
      {placeholder === undefined ? null : <Overlay.Content>{placeholder}</Overlay.Content>}
    </Overlay>
  );
}

function ProjectRow({ project, onPress }: { project: WorkspaceInfo; onPress: () => void }) {
  const theme = useTheme();

  return (
    <Button onPress={onPress} modifiers={[accessibilityHint("Starts a new agent in this project")]}>
      <HStack spacing={space.slot}>
        <Image
          systemName="folder"
          color={theme.label}
          modifiers={[
            font({ textStyle: "title3" }),
            frame({ minWidth: sizes.glyphSlot }),
            accessibilityHidden(),
          ]}
        />
        <VStack alignment="leading">
          <Text modifiers={[foregroundStyle(theme.label)]}>{projectName(project)}</Text>
          <Text
            modifiers={[
              font({ textStyle: "footnote", design: "monospaced" }),
              foregroundStyle(theme.secondaryLabel),
              lineLimit(1),
              truncationMode("middle"),
            ]}
          >
            {projectPath(project)}
          </Text>
        </VStack>
        <Spacer />
        <Image
          systemName="square.and.pencil"
          color={theme.link}
          modifiers={[accessibilityHidden()]}
        />
      </HStack>
    </Button>
  );
}

function projectsPlaceholder(projects: Projects, host: string): ReactNode {
  switch (projects.kind) {
    case "loading":
      return <ProgressView />;
    case "failed":
      return (
        <ContentUnavailableView
          title="Can’t load projects"
          description={projects.message}
          systemImage="desktopcomputer.trianglebadge.exclamationmark"
          actions={<Button label="Try Again" onPress={projects.retry} />}
        />
      );
    case "ready":
      return projects.available.length === 0 ? (
        <ContentUnavailableView title={`No projects on ${host}`} systemImage="folder" />
      ) : undefined;
    default: {
      const exhaustive: never = projects;

      return exhaustive;
    }
  }
}
