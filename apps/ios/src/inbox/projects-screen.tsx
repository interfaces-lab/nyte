import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { LegendList } from "@legendapp/list/react-native";
import { router } from "expo-router";
import { Stack } from "expo-router/stack";
import { useHeaderHeight } from "expo-router/react-navigation";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { css, html } from "react-strict-dom";
import type { WorkspaceId, WorkspaceInfo } from "@nyte-ai/sdk";
import { projectName, projectPath } from "../composer/projects.ts";
import type { Projects } from "../composer/projects.ts";
import { useHost } from "../computers/host-context.tsx";
import { Button } from "../ui/button.tsx";
import { Card } from "../ui/card.tsx";
import { useDrawer } from "../ui/drawer.tsx";
import { useKeyCommand } from "../ui/key-commands.ts";
import { Inset, ReadingColumn } from "../ui/layout.tsx";
import { Loader } from "../ui/loader.tsx";
import { Disclosure, Row, rowHeights } from "../ui/row.tsx";
import { iconSizes, space, textStyles, textTones, useTheme } from "../ui/theme.ts";
import { Unavailable } from "../ui/unavailable.tsx";
import { useShown } from "../workspace/pane.ts";
import { CommandPalette } from "./command-palette.tsx";
import { useInboxActions } from "./inbox-actions.ts";
import { useInbox } from "./inbox-data.ts";
import { InboxList } from "./inbox-list.tsx";
import { InboxToolbar } from "./inbox-toolbar.tsx";
import { paletteCommands } from "./palette-commands.ts";
import { useSessionActions } from "./session-actions.ts";
import { SessionRowContext } from "./session-row.tsx";

const EVERY_PROJECT = { search: "", project: undefined, show: "all" } as const;

function openProject(workspace: WorkspaceId | undefined) {
  if (workspace === undefined) {
    router.navigate("/(projects)/projects");
    return;
  }

  router.navigate({ pathname: "/(projects)/project/[id]", params: { id: workspace } });
}

function useProjectPage(workspace?: WorkspaceId) {
  const { host, hosts } = useHost();
  const shown = useShown();
  const drawer = useDrawer();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const filter = workspace === undefined ? EVERY_PROJECT : { ...EVERY_PROJECT, project: workspace };
  const inbox = useInbox(filter);
  const actions = useInboxActions({
    folders: inbox.folders,
    openPalette: () => {
      if (drawer?.open) drawer.hide(true);
      setPaletteOpen(true);
    },
    chooseProject: openProject,
  });

  useKeyCommand("palette", shown ? actions.openPalette : undefined);
  useKeyCommand("newAgent", shown ? () => actions.startAgent(workspace) : undefined);

  return {
    inbox,
    actions,
    filter,
    paletteOpen,
    closePalette: () => setPaletteOpen(false),
    host,
    hosts,
  };
}

export function ProjectsScreen() {
  const page = useProjectPage();
  const header = useHeaderHeight();
  const bottom = useSafeAreaInsets().bottom;
  const projects = page.inbox.folders;
  const rows = projects.kind === "ready" ? projects.all : [];

  return (
    <>
      <InboxToolbar inbox={page.inbox} actions={page.actions} search={undefined} />
      <ReadingColumn>
        <LegendList
          data={rows}
          keyExtractor={(project) => project.id}
          estimatedItemSize={rowHeights.chat + space.control * 2 + space.slot}
          renderItem={({ item }) => <ProjectCard project={item} />}
          ListHeaderComponent={
            <Inset>
              <html.h1 style={[textStyles.sheetTitle, styles.heading]}>Projects</html.h1>
            </Inset>
          }
          ListEmptyComponent={<ProjectListState projects={projects} />}
          style={frame.fill}
          contentContainerStyle={{
            paddingTop: header + space.section,
            paddingBottom: bottom + space.turn,
          }}
          contentInsetAdjustmentBehavior="never"
          scrollIndicatorInsets={{ top: header, bottom }}
        />
      </ReadingColumn>
      <CommandPalette
        open={page.paletteOpen}
        sessions={page.inbox.sessions}
        staleSince={page.inbox.staleSince}
        commands={paletteCommands({
          host: page.host,
          hosts: page.hosts,
          inbox: page.inbox,
          actions: page.actions,
          show: "all",
        })}
        onClose={page.closePalette}
      />
    </>
  );
}

function ProjectCard({ project }: { project: WorkspaceInfo }) {
  const name = projectName(project);
  const path = projectPath(project);
  const unavailable = project.availability.kind !== "available";

  return (
    <Inset>
      <html.div style={styles.project}>
        <Card>
          <Row
            height="chat"
            lane="text"
            onPress={() => openProject(project.id)}
            accessibilityLabel={[name, path, unavailable ? "Unavailable" : undefined]
              .filter(Boolean)
              .join(", ")}
            title={<html.span style={[textStyles.listTitle, styles.name]}>{name}</html.span>}
            subtitle={
              <html.span style={[textStyles.code, textTones.secondaryLabel, styles.path]}>
                {path}
              </html.span>
            }
            meta={
              unavailable ? <html.span style={textStyles.meta}>Unavailable</html.span> : undefined
            }
            trailing={<Disclosure />}
            separator={false}
          />
        </Card>
      </html.div>
    </Inset>
  );
}

function ProjectListState({ projects }: { projects: Projects }) {
  const theme = useTheme();

  if (projects.kind === "loading") {
    return (
      <View
        style={frame.loading}
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel="Loading projects"
      >
        <Loader size={iconSizes.row} color={theme.secondaryLabel} />
      </View>
    );
  }

  if (projects.kind === "failed") {
    return (
      <Unavailable
        title="Couldn’t load projects"
        description={projects.message}
        systemImage="exclamationmark.triangle"
        actions={[{ label: "Try Again", onPress: projects.retry }]}
      />
    );
  }

  return (
    <Unavailable
      title="No projects"
      description="Add a project on your Mac to see it here."
      systemImage="square.stack.3d.up"
    />
  );
}

export function ProjectScreen({ workspace }: { workspace: WorkspaceId }) {
  const page = useProjectPage(workspace);
  const header = useHeaderHeight();
  const bottom = useSafeAreaInsets().bottom;
  const projects = page.inbox.folders;
  const project =
    projects.kind === "ready" ? projects.all.find((item) => item.id === workspace) : undefined;
  const sessionActions = useSessionActions(page.inbox.status);

  return (
    <>
      <Stack.Screen options={{ title: project === undefined ? "Project" : projectName(project) }} />
      <InboxToolbar inbox={page.inbox} actions={page.actions} search={undefined} hostMenu={false} />
      {projects.kind !== "ready" || project === undefined ? (
        <View style={[frame.state, { paddingTop: header, paddingBottom: bottom }]}>
          {projects.kind !== "ready" ? (
            <ProjectListState projects={projects} />
          ) : (
            <Unavailable
              title="Project not found"
              description="This project is no longer available on this host."
              systemImage="square.stack.3d.up"
            />
          )}
        </View>
      ) : (
        <SessionRowContext
          value={{
            now: page.inbox.now,
            staleSince: page.inbox.staleSince,
            actions: sessionActions,
          }}
        >
          <InboxList
            inbox={page.inbox}
            filter={page.filter}
            actions={page.actions}
            header={
              <Inset>
                <html.div style={styles.summary}>
                  <html.p style={[textStyles.code, textTones.secondaryLabel, styles.fullPath]}>
                    {projectPath(project)}
                  </html.p>
                  {project.availability.kind === "available" ? (
                    <Button
                      label="New chat"
                      systemImage="plus"
                      size="small"
                      onPress={() => page.actions.startAgent(workspace)}
                    />
                  ) : (
                    <html.p style={[textStyles.meta, styles.fullPath]}>
                      This project cannot start a chat right now.
                    </html.p>
                  )}
                </html.div>
              </Inset>
            }
          />
        </SessionRowContext>
      )}
      <CommandPalette
        open={page.paletteOpen}
        sessions={page.inbox.sessions}
        staleSince={page.inbox.staleSince}
        commands={paletteCommands({
          host: page.host,
          hosts: page.hosts,
          inbox: page.inbox,
          actions: page.actions,
          show: "all",
        })}
        onClose={page.closePalette}
      />
    </>
  );
}

const frame = StyleSheet.create({
  fill: { flex: 1 },
  state: { flex: 1, justifyContent: "center" },
  loading: { minHeight: space.empty * 2, alignItems: "center", justifyContent: "center" },
});

const styles = css.create({
  heading: { margin: 0, paddingBottom: space.gutter },
  project: { paddingBottom: space.slot },
  name: { lineClamp: 1, textAlign: "start" },
  path: { lineClamp: 1, textAlign: "start" },
  summary: {
    display: "flex",
    flexDirection: "column",
    gap: space.slot,
    paddingTop: space.control,
    paddingBottom: space.gutter,
  },
  fullPath: { margin: 0 },
});
