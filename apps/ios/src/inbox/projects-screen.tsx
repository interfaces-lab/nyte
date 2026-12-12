import { StyleSheet, View } from "react-native";
import { AnimatedLegendList } from "@legendapp/list/reanimated";
import { useCommandPull } from "./command-pull-view.tsx";
import { Stack } from "expo-router/stack";
import { css, html } from "react-strict-dom";
import type { IdWorkspace } from "@nyte-ai/sdk/server";
import { formatTimeAgo } from "@nyte-ai/sdk/view";
import { projectName, projectPath } from "../composer/projects.ts";
import type { Projects } from "../composer/projects.ts";
import { folderLabel } from "../composer/project-workspaces.ts";
import { useHostStatus } from "../computers/host-context.tsx";
import { OfflineEmptyState } from "../ui/offline-empty-state.tsx";
import { BottomFade } from "../ui/bottom-fade.tsx";
import { DrawerSwipeArea } from "../ui/drawer.tsx";
import { Glyph } from "../ui/glyph.tsx";
import { useKeyCommand } from "../ui/key-commands.ts";
import { Inset, ReadingColumn, Screen, useScrollLayout } from "../ui/layout.tsx";
import { Loader } from "../ui/loader.tsx";
import { FolderIcon } from "./folder-icon.tsx";
import { runStateTones } from "../ui/run-state.ts";
import { Disclosure, Row, rowHeights } from "../ui/row.tsx";
import { iconSizes, space, textStyles, textTones, useTheme } from "../ui/theme.ts";
import { Unavailable } from "../ui/unavailable.tsx";
import { FolderTerminalsRow } from "../terminal/folder-terminals-row.tsx";
import { useShown } from "../workspace/pane.ts";
import { CommandPalette, useCommandPalette } from "./command-palette.tsx";
import { openProject, useInboxActions } from "./inbox-actions.ts";
import { useInbox } from "./inbox-data.ts";
import { InboxList } from "./inbox-list.tsx";
import { foldersByActivity } from "./sessions.ts";
import type { FolderRow } from "./sessions.ts";
import { InboxToolbar } from "./inbox-toolbar.tsx";

function useProjectPage(workspace?: IdWorkspace) {
  const shown = useShown();
  const palette = useCommandPalette(shown);
  const filter = { search: "", project: workspace, show: "all", seekMatches: shown } as const;
  const inbox = useInbox(filter);
  const actions = useInboxActions({
    folders: inbox.folders,
    openPalette: palette.show,
  });

  useKeyCommand("newAgent", shown ? () => actions.startAgent(workspace) : undefined);

  return { inbox, actions, palette, shown };
}

export function ProjectsScreen() {
  const page = useProjectPage();
  const scroll = useScrollLayout({
    header: "automatic",
    extraTop: space.gutter,
    extraBottom: space.turn + space.section,
  });
  const pull = useCommandPull(page.actions.openPalette, scroll.insets.top);
  const projects = page.inbox.folders;
  const rows =
    projects.kind === "ready"
      ? foldersByActivity(
          projects.all,
          page.inbox.chats,
          page.inbox.marks,
          page.inbox.staleSince !== undefined,
        )
      : [];

  return (
    <>
      <InboxToolbar primary inbox={page.inbox} actions={page.actions} />
      <DrawerSwipeArea active={page.shown && !page.palette.open}>
        <ReadingColumn>
          <AnimatedLegendList
            onScroll={pull}
            alwaysBounceVertical
            scrollEventThrottle={16}
            data={rows}
            keyExtractor={(row) => row.project.id}
            estimatedItemSize={rowHeights.single + space.control * 2}
            renderItem={({ item, index }) => (
              <ProjectRow row={item} now={page.inbox.now} last={index === rows.length - 1} />
            )}
            ListHeaderComponent={
              <Inset>
                <html.div style={styles.heading}>
                  <html.h1 style={[textStyles.sheetTitle, styles.name]}>Folders</html.h1>
                  {rows.length === 0 ? null : (
                    <html.span style={textStyles.sectionLabel}>{String(rows.length)}</html.span>
                  )}
                </html.div>
              </Inset>
            }
            ListEmptyComponent={<ProjectListState projects={projects} />}
            style={frame.fill}
            contentContainerStyle={scroll.contentContainerStyle}
            contentInsetAdjustmentBehavior={scroll.contentInsetAdjustmentBehavior}
            automaticallyAdjustsScrollIndicatorInsets={
              scroll.automaticallyAdjustsScrollIndicatorInsets
            }
            scrollIndicatorInsets={scroll.scrollIndicatorInsets}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
          />
        </ReadingColumn>
        <BottomFade />
      </DrawerSwipeArea>
      <CommandPalette palette={page.palette} inbox={page.inbox} actions={page.actions} />
    </>
  );
}

function ProjectRow({
  row: { project, status, label, latest },
  now,
  last,
}: {
  row: FolderRow;
  now: number;
  last: boolean;
}) {
  const path = projectPath(project);
  const { name, location } = folderLabel(path);
  const unavailable = !project.exists;
  const quiet = status === "finished" || status === "neutral";
  const detail = unavailable ? "Unavailable" : quiet ? undefined : label;
  const time = latest > 0 ? formatTimeAgo(latest, now) : undefined;

  return (
    <Row
      onPress={() => openProject(project.id)}
      accessibilityLabel={[name, detail, location === undefined ? undefined : path, time]
        .filter(Boolean)
        .join(", ")}
      leading={<FolderIcon unavailable={unavailable} waiting={status === "needsYou"} />}
      title={<html.span style={[textStyles.rowTitle, styles.name]}>{name}</html.span>}
      subtitle={
        location === undefined && detail === undefined ? undefined : (
          <html.span style={[textStyles.meta, styles.path]}>
            {detail === undefined ? null : (
              <html.span
                style={unavailable ? textTones.secondaryLabel : textTones[runStateTones[status]]}
              >
                {detail}
              </html.span>
            )}
            {detail !== undefined && location !== undefined ? " · " : null}
            {location}
          </html.span>
        )
      }
      meta={
        time === undefined ? undefined : (
          <html.span style={[textStyles.stamp, styles.stamp]}>{time}</html.span>
        )
      }
      trailing={<Disclosure />}
      separator={!last}
    />
  );
}

function ProjectListState({ projects }: { projects: Projects }) {
  const theme = useTheme();
  const { copy } = useHostStatus();
  if (copy.shown && (projects.kind !== "ready" || projects.all.length === 0)) {
    return <OfflineEmptyState resource="folders" />;
  }

  if (projects.kind === "loading") {
    return (
      <View
        style={frame.loading}
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel="Loading folders"
      >
        <Loader size={iconSizes.row} color={theme.secondaryLabel} />
      </View>
    );
  }

  if (projects.kind === "failed") {
    return (
      <Unavailable
        title="Couldn’t load folders"
        description={projects.message}
        systemImage="exclamationmark.triangle"
      />
    );
  }

  return (
    <Unavailable
      title="No folders"
      description="Add a folder on your Mac to see it here."
      systemImage="folder"
    />
  );
}

export function ProjectScreen({ workspace }: { workspace: IdWorkspace }) {
  const page = useProjectPage(workspace);
  const projects = page.inbox.folders;
  const project =
    projects.kind === "ready" ? projects.all.find((item) => item.id === workspace) : undefined;

  return (
    <>
      <Stack.Screen
        options={{
          title: project === undefined ? "Folder" : projectName(project),
          scrollEdgeEffects: project
            ? { top: "soft", bottom: "hidden" }
            : { top: "hidden", bottom: "hidden" },
        }}
      />
      <InboxToolbar
        inbox={page.inbox}
        actions={page.actions}
        primary={false}
        workspace={workspace}
      />
      {project === undefined ? (
        <Screen centered readingColumn background="transparent">
          {projects.kind !== "ready" ? (
            <ProjectListState projects={projects} />
          ) : (
            <Unavailable
              title="Folder not found"
              description="This folder is no longer available on this host."
              systemImage="folder"
            />
          )}
        </Screen>
      ) : (
        <InboxList
          inbox={page.inbox}
          actions={page.actions}
          header={
            <>
              <Inset>
                <html.div style={styles.summary}>
                  <html.div style={styles.location}>
                    <Glyph name="folder.fill" size="activity" tone="link" />
                    <html.p style={[textStyles.meta, styles.fullPath]}>
                      {projectPath(project)}
                    </html.p>
                  </html.div>
                  {project.exists ? null : (
                    <html.p style={[textStyles.meta, styles.fullPath]}>
                      This folder cannot start a chat right now.
                    </html.p>
                  )}
                </html.div>
              </Inset>
              <FolderTerminalsRow
                workspace={project}
                workspaces={projects.kind === "ready" ? projects.all : []}
              />
            </>
          }
        />
      )}
      <CommandPalette palette={page.palette} inbox={page.inbox} actions={page.actions} />
    </>
  );
}

const frame = StyleSheet.create({
  fill: { flex: 1 },
  loading: { minHeight: space.empty * 2, alignItems: "center", justifyContent: "center" },
});

const styles = css.create({
  heading: {
    display: "flex",
    flexDirection: "row",
    alignItems: "baseline",
    gap: space.control,
    paddingBottom: space.control,
  },
  name: { margin: 0, lineClamp: 1, textAlign: "start" },
  stamp: { flexShrink: 0, textAlign: "end" },
  path: { lineClamp: 1, textAlign: "start", paddingTop: space.tight / 2 },
  summary: {
    display: "flex",
    flexDirection: "column",
    gap: space.slot,
    paddingTop: space.control,
    paddingBottom: space.gutter,
  },
  location: { display: "flex", flexDirection: "row", gap: space.control, alignItems: "center" },
  fullPath: { margin: 0, minWidth: 0, flexShrink: 1 },
});
