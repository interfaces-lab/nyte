import { ScrollView } from "react-native";
import { css, html } from "react-strict-dom";
import { useHost } from "../computers/host-context.tsx";
import { workspaceName, workspacePath } from "../composer/workspace-menu.ts";
import { useRegistryFolders } from "../composer/workspace-start.tsx";
import { Button } from "../ui/button.tsx";
import { EmptyState } from "../ui/empty-state.tsx";
import { Glyph } from "../ui/glyph.tsx";
import { SettingsGroup } from "../ui/group.tsx";
import { Loader } from "../ui/loader.tsx";
import { Row } from "../ui/row.tsx";
import { glyphs, space, textStyles, textTones, useTheme } from "../ui/theme.ts";

export function ProjectsScreen() {
  const theme = useTheme();
  const { connection } = useHost();
  const registry = useRegistryFolders();

  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic">
      {registry.kind === "loading" ? (
        <html.div style={styles.loading}>
          <Loader size={glyphs.row} color={theme.secondaryLabel} />
        </html.div>
      ) : registry.kind === "failed" ? (
        <EmptyState
          title="Can’t load projects"
          description={registry.message}
          systemImage="desktopcomputer.trianglebadge.exclamationmark"
        >
          <Button label="Try Again" size="compact" onPress={registry.refresh} />
        </EmptyState>
      ) : registry.ready.length === 0 ? (
        <EmptyState title={`No projects on ${connection.name}`} systemImage="folder" />
      ) : (
        <SettingsGroup header={`On ${connection.name}`} lane="list">
          {registry.ready.map((workspace, index) => (
            <Row
              key={workspace.id}
              height="double"
              leading={<Glyph name="folder.fill" tone="link" />}
              title={workspaceName(workspace)}
              subtitle={
                <html.span style={[textStyles.code, textTones.secondary, styles.path]}>
                  {workspacePath(workspace)}
                </html.span>
              }
              last={index === registry.ready.length - 1}
            />
          ))}
        </SettingsGroup>
      )}
    </ScrollView>
  );
}

const styles = css.create({
  loading: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    paddingBlock: space.empty,
  },
  path: { textAlign: "start", lineClamp: 1 },
});
