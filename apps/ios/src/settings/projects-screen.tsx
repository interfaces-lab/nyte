import {
  Button,
  ContentUnavailableView,
  Form,
  Label,
  Overlay,
  ProgressView,
  Section,
  Text,
  VStack,
} from "@expo/ui/swift-ui";
import {
  font,
  foregroundStyle,
  lineLimit,
  textSelection,
  truncationMode,
} from "@expo/ui/swift-ui/modifiers";
import { useHost } from "../computers/host-context.tsx";
import { workspaceName, workspacePath } from "../composer/workspace-menu.ts";
import { useRegistryFolders } from "../composer/workspace-start.tsx";
import { useTheme } from "../ui/theme.ts";
import { pageModifiers } from "./setting-rows.tsx";

/** The active host's projects with their paths. Loading, failure and an empty host show over the empty form. */
export function ProjectsPage() {
  const theme = useTheme();
  const { connection } = useHost();
  const registry = useRegistryFolders();
  const projects = registry.kind === "ready" ? registry.ready : [];

  return (
    <Overlay>
      <Form modifiers={pageModifiers("Projects", theme)}>
        {projects.length === 0 ? null : (
          <Section title={`On ${connection.name}`}>
            {projects.map((workspace) => (
              <Label key={workspace.id} systemImage="folder.fill">
                <VStack alignment="leading">
                  <Text>{workspaceName(workspace)}</Text>
                  <Text
                    modifiers={[
                      font({ textStyle: "footnote", design: "monospaced" }),
                      foregroundStyle(theme.secondaryLabel),
                      lineLimit(1),
                      truncationMode("middle"),
                      textSelection(true),
                    ]}
                  >
                    {workspacePath(workspace)}
                  </Text>
                </VStack>
              </Label>
            ))}
          </Section>
        )}
      </Form>
      {registry.kind === "loading" ? (
        <Overlay.Content>
          <ProgressView />
        </Overlay.Content>
      ) : registry.kind === "failed" ? (
        <Overlay.Content>
          <ContentUnavailableView
            title="Can’t load projects"
            description={registry.message}
            systemImage="desktopcomputer.trianglebadge.exclamationmark"
            actions={<Button label="Try Again" onPress={registry.refresh} />}
          />
        </Overlay.Content>
      ) : projects.length === 0 ? (
        <Overlay.Content>
          <ContentUnavailableView
            title={`No projects on ${connection.name}`}
            systemImage="folder"
          />
        </Overlay.Content>
      ) : null}
    </Overlay>
  );
}
