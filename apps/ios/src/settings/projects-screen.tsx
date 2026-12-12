import { router } from "expo-router";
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
  disabled,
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
import { folderLabel } from "../composer/project-workspaces.ts";
import { projectPath } from "../composer/projects.ts";
import type { Projects } from "../composer/projects.ts";
import { updatedLabel } from "../inbox/sessions.ts";
import { workspacesRecord } from "../store/records.ts";
import { sizes, space, useTheme } from "../ui/theme.ts";
import { pageModifiers } from "./setting-rows.tsx";

/**
 * Settings › Projects: the active host's projects, each starting a new agent in it. While the host
 * isn't answering it lists the saved projects and says how old they are.
 */
export function ProjectsPage({ projects }: { projects: Projects }) {
  const theme = useTheme();
  const { host, store } = useHost();
  const status = useHostStatus().status;
  const now = useSecondClock(false);
  const hasFolders = projects.kind === "ready" && projects.all.length > 0;
  const savedAt = workspacesRecord.read(store.records)?.savedAt;
  const answering = status.kind === "live" || status.kind === "syncing";
  const footer =
    answering || savedAt === undefined
      ? PROJECTS_FOOTER
      : `${PROJECTS_FOOTER} ${updatedLabel(savedAt, now)}.`;

  return (
    <Overlay>
      <Form modifiers={pageModifiers("Folders", theme)}>
        {hasFolders ? (
          <Section title={`Folders on ${host.name}`} footer={<Text>{footer}</Text>}>
            {projects.all.map((project) => (
              <ProjectRow
                key={project.id}
                project={project}
                onPress={() => {
                  projects.choose(project.id);
                  router.replace("/new");
                }}
              />
            ))}
          </Section>
        ) : null}
      </Form>
      {hasFolders ? null : (
        <Overlay.Content>
          {projects.kind === "loading" ? (
            <ProgressView />
          ) : projects.kind === "failed" ? (
            <ContentUnavailableView
              title="Can’t load folders"
              description={projects.message}
              systemImage="desktopcomputer.trianglebadge.exclamationmark"
              actions={<Button label="Try Again" onPress={projects.retry} />}
            />
          ) : (
            <ContentUnavailableView title={`No folders on ${host.name}`} systemImage="folder" />
          )}
        </Overlay.Content>
      )}
    </Overlay>
  );
}

function ProjectRow({ project, onPress }: { project: WorkspaceInfo; onPress: () => void }) {
  const theme = useTheme();
  const { name, location } = folderLabel(projectPath(project));
  const available = project.availability.kind === "available";

  return (
    <Button
      onPress={onPress}
      modifiers={
        available ? [accessibilityHint("Starts a new agent in this folder")] : [disabled(true)]
      }
    >
      <HStack spacing={space.slot}>
        <Image
          systemName={available ? "folder.fill" : "folder.badge.questionmark"}
          color={available ? theme.link : theme.secondaryLabel}
          modifiers={[
            font({ textStyle: "title3" }),
            frame({ minWidth: sizes.glyphSlot }),
            accessibilityHidden(),
          ]}
        />
        <VStack alignment="leading">
          <Text modifiers={[foregroundStyle(theme.label)]}>{name}</Text>
          {location === undefined ? null : (
            <Text
              modifiers={[
                font({ textStyle: "footnote" }),
                foregroundStyle(theme.secondaryLabel),
                lineLimit(1),
                truncationMode("middle"),
              ]}
            >
              {location}
            </Text>
          )}
        </VStack>
        <Spacer />
        {available ? (
          <Image
            systemName="square.and.pencil"
            color={theme.link}
            modifiers={[accessibilityHidden()]}
          />
        ) : (
          <Text modifiers={[font({ textStyle: "footnote" })]}>Unavailable</Text>
        )}
      </HStack>
    </Button>
  );
}
