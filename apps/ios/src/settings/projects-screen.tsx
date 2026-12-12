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
  SwipeActions,
  Text,
  VStack,
} from "@expo/ui/swift-ui";
import {
  accessibilityHidden,
  accessibilityHint,
  accessibilityLabel,
  disabled,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  tint,
  truncationMode,
} from "@expo/ui/swift-ui/modifiers";
import type { WorkspacesWorkspace } from "@nyte-ai/sdk/server";
import { useHost, useHostStatus } from "../computers/host-context.tsx";
import { useSecondClock } from "../ui/second-clock.ts";
import { folderLabel } from "../composer/project-workspaces.ts";
import { projectName, projectPath } from "../composer/projects.ts";
import type { Projects } from "../composer/projects.ts";
import { updatedLabel } from "../inbox/sessions.ts";
import { useServerFeeds } from "../inbox/server-feeds.tsx";
import { sizes, space, swipeTints, tileTints, useTheme } from "../ui/theme.ts";
import { firstSectionMargin, formModifiers } from "../ui/form-sheet.tsx";
import {
  changeFolderTrust,
  confirmRemoveFolder,
  promptAddFolder,
  promptRenameFolder,
  setFolderPinned,
} from "./folder-actions.ts";

const PROJECTS_FOOTER =
  "Tap an available folder to start a new agent there. Swipe one to pin, trust, rename or remove it.";

/**
 * Settings › Folders: the server's folders, each starting a new agent in it. A swipe pins, trusts,
 * renames or removes one, and Add Folder adds one by its path. While the host isn't answering it
 * lists the saved folders and says how old they are.
 */
export function ProjectsPage({ projects }: { projects: Projects }) {
  const theme = useTheme();
  const { host, connection } = useHost();
  const status = useHostStatus().status;
  const now = useSecondClock(false);
  const folders = projects.kind === "ready" ? projects.all : [];
  const savedAt = useServerFeeds().awaySince;
  const answering = status.kind === "live" || status.kind === "syncing";
  const footer =
    answering || savedAt === undefined
      ? PROJECTS_FOOTER
      : `${PROJECTS_FOOTER} ${updatedLabel(savedAt, now)}.`;
  const addFolder = () =>
    promptAddFolder({
      connection,
      host: host.name,
      known: folders.map((folder) => folder.path),
    });

  return (
    <Overlay>
      <Form modifiers={formModifiers("Folders", theme)}>
        {folders.length > 0 ? (
          <Section
            title={`Folders on ${host.name}`}
            modifiers={[firstSectionMargin]}
            footer={<Text>{footer}</Text>}
          >
            {folders.map((folder) => (
              <SwipeActions key={folder.id}>
                <ProjectRow
                  project={folder}
                  onPress={() => {
                    if (projects.kind === "ready") projects.choose(folder.id);
                    router.replace("/new");
                  }}
                />
                <SwipeActions.Actions edge="leading">
                  <Button
                    label={folder.pinned === true ? "Unpin" : "Pin"}
                    systemImage={folder.pinned === true ? "pin.slash" : "pin"}
                    onPress={() => setFolderPinned(connection, folder, folder.pinned !== true)}
                    modifiers={[tint(swipeTints.pin)]}
                  />
                  <Button
                    label={folder.trusted ? "Untrust" : "Trust"}
                    systemImage={folder.trusted ? "shield.slash" : "checkmark.shield"}
                    onPress={() => changeFolderTrust(connection, folder, !folder.trusted)}
                    modifiers={[tint(tileTints.blue)]}
                  />
                </SwipeActions.Actions>
                <SwipeActions.Actions edge="trailing" allowsFullSwipe={false}>
                  <Button
                    // oxlint-disable-next-line jsx-a11y/aria-role -- a SwiftUI ButtonRole, not an ARIA role
                    role="destructive"
                    label="Remove"
                    systemImage="trash"
                    onPress={() => confirmRemoveFolder(connection, folder)}
                  />
                  <Button
                    label="Rename"
                    systemImage="pencil"
                    onPress={() => promptRenameFolder(connection, folder)}
                    modifiers={[tint(tileTints.gray)]}
                  />
                </SwipeActions.Actions>
              </SwipeActions>
            ))}
            <Button label="Add Folder…" systemImage="folder.badge.plus" onPress={addFolder} />
          </Section>
        ) : null}
      </Form>
      {folders.length > 0 ? null : (
        <Overlay.Content>
          {projects.kind === "loading" ? (
            <ProgressView />
          ) : projects.kind === "failed" ? (
            <ContentUnavailableView
              title="Can’t load folders"
              description={projects.message}
              systemImage="desktopcomputer.trianglebadge.exclamationmark"
            />
          ) : (
            <ContentUnavailableView
              title={`No folders on ${host.name}`}
              systemImage="folder"
              actions={<Button label="Add Folder…" onPress={addFolder} />}
            />
          )}
        </Overlay.Content>
      )}
    </Overlay>
  );
}

function ProjectRow({ project, onPress }: { project: WorkspacesWorkspace; onPress: () => void }) {
  const theme = useTheme();
  const { location } = folderLabel(projectPath(project));
  const detail = [location, project.trusted ? "Trusted" : undefined].filter(
    (part) => part !== undefined,
  );
  const available = project.exists;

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
          <HStack spacing={space.glyphLabel}>
            <Text modifiers={[foregroundStyle(theme.label)]}>{projectName(project)}</Text>
            {project.pinned === true ? (
              <Image
                systemName="pin.fill"
                color={theme.secondaryLabel}
                modifiers={[font({ textStyle: "caption" }), accessibilityLabel("Pinned")]}
              />
            ) : null}
          </HStack>
          {detail.length === 0 ? null : (
            <Text
              modifiers={[
                font({ textStyle: "footnote" }),
                foregroundStyle(theme.secondaryLabel),
                lineLimit(1),
                truncationMode("middle"),
              ]}
            >
              {detail.join(" · ")}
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
