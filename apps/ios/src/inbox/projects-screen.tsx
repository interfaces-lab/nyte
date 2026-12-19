import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useIsFocused } from "expo-router";
import { StyleSheet, View } from "react-native";
import { AnimatedLegendList } from "@legendapp/list/reanimated";
import { useCommandPull } from "./command-pull-view.tsx";
import { Stack } from "expo-router/stack";
import { css, html } from "react-strict-dom";
import type { IdWorkspace } from "@nyte-ai/sdk/server";
import { formatTimeAgo } from "@nyte-ai/sdk/view";
import { folderLabel, projectName } from "../composer/projects.ts";
import type { Projects } from "../composer/projects.ts";
import { useConnection, useHostLive, useHostPresentation } from "../computers/host-context.tsx";
import { awaitingHost } from "../computers/host-status.ts";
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
import { CommandPalette, useCommandPalette } from "./command-palette.tsx";
import { openProject, useInboxActions } from "./inbox-actions.ts";
import { useInbox } from "./inbox-data.ts";
import { InboxList } from "./inbox-list.tsx";
import { foldersByActivity } from "./sessions.ts";
import type { FolderRow } from "./sessions.ts";
import { usageDays, usageReport, usageValue } from "./usage.ts";
import type { Measure } from "./usage.ts";
import { UsageHeader } from "./usage-header.tsx";
import { InboxToolbar } from "./inbox-toolbar.tsx";
import { Text } from "@nyte-ai/ui/text";

function useProjectPage(workspace?: IdWorkspace) {
  const shown = useIsFocused();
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

/**
 * The Usage tab: what the server's agents cost or used over the last 7, 30 or 90 days, read with
 * `usage.list` every minute while the tab shows and the server answers. Below the chart it lists
 * the folders by amount, each opening its chats, or the chats by amount.
 */
export function UsageScreen() {
  const page = useProjectPage();
  const scroll = useScrollLayout({
    header: "automatic",
    extraTop: space.gutter,
    extraBottom: space.turn + space.section,
  });
  const pull = useCommandPull(page.actions.openPalette, scroll.insets.top);
  const projects = page.inbox.folders;
  const connection = useConnection();
  const live = useHostLive();
  const [range, setRange] = useState(7);
  const [measure, setMeasure] = useState<Measure>("cost");
  const [selected, setSelected] = useState<string>();
  const [split, setSplit] = useState("Folders");
  const days = usageDays(page.inbox.now, range);
  const params = {
    since: days[0],
    until: days.at(-1),
    zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
  const query = useQuery({
    queryKey: ["usage", params],
    queryFn: ({ signal }) => connection.call("usage.list", params, { signal }),
    enabled: page.shown && live,
    refetchInterval: 60_000,
    retry: false,
  });
  const day =
    selected && days.indexOf(selected) % (range === 90 ? 7 : 1) === 0 && days.includes(selected)
      ? selected
      : undefined;
  const report =
    query.data &&
    usageReport(query.data, days, projects.kind === "ready" ? projects.all : [], measure, day);
  const folders =
    projects.kind === "ready"
      ? foldersByActivity(
          projects.all,
          page.inbox.chats,
          page.inbox.marks,
          page.inbox.staleSince !== undefined,
        )
      : [];
  const amounts = report?.folders;
  const unassigned = amounts?.get("");
  const rows =
    split === "Chats"
      ? (report?.chatRows ?? [])
      : [
          ...folders.sort(
            (a, b) => (amounts?.get(b.project.id) ?? 0) - (amounts?.get(a.project.id) ?? 0),
          ),
          ...(unassigned === undefined || projects.kind !== "ready"
            ? []
            : [{ id: "", value: unassigned, title: "Other folders" }]),
        ];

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
            keyExtractor={(row) => ("project" in row ? row.project.id : row.id || "unassigned")}
            estimatedItemSize={rowHeights.single + space.control * 2}
            renderItem={({ item, index }) =>
              "project" in item ? (
                <ProjectRow
                  row={item}
                  now={page.inbox.now}
                  last={index === rows.length - 1}
                  amount={
                    amounts === undefined
                      ? undefined
                      : usageValue(amounts.get(item.project.id) ?? 0, measure)
                  }
                />
              ) : (
                <Row
                  inset="composer"
                  label={
                    <html.span style={textStyles.rowTitle}>
                      {item.title || "Untitled chat"}
                    </html.span>
                  }
                  meta={
                    <html.span style={textStyles.content}>
                      {usageValue(item.value, measure)}
                    </html.span>
                  }
                  separator={index !== rows.length - 1}
                  {...(item.id
                    ? { href: `/chat/${item.id}` as const, trailing: <Disclosure /> }
                    : {})}
                />
              )
            }
            ListHeaderComponent={
              <UsageHeader
                range={range}
                onRangeChange={(n) => {
                  setRange(n);
                  setSelected(undefined);
                }}
                days={days}
                report={report}
                measure={measure}
                onMeasureToggle={() => setMeasure(measure === "cost" ? "tokens" : "cost")}
                selected={day}
                onSelect={setSelected}
                split={split}
                onSplitChange={setSplit}
                notice={
                  !live
                    ? report
                      ? "Showing saved usage."
                      : "Connect to the host to load usage."
                    : query.isError
                      ? "Couldn’t update usage."
                      : undefined
                }
                onRetry={() => void query.refetch()}
              />
            }
            ListEmptyComponent={
              split === "Folders" ? <ProjectListState projects={projects} /> : null
            }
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
  amount,
  last,
}: {
  row: FolderRow;
  now: number;
  amount: string | undefined;
  last: boolean;
}) {
  const path = project.path;
  const { name, location } = folderLabel(path);
  const unavailable = !project.exists;
  const quiet = status === "finished" || status === "neutral";
  const detail = unavailable ? "Unavailable" : quiet ? undefined : label;
  const meta = amount ?? (latest > 0 ? formatTimeAgo(latest, now) : undefined);

  return (
    <Row
      inset="composer"
      onClick={() => openProject(project.id)}
      accessibilityLabel={[name, detail, location === undefined ? undefined : path, meta]
        .filter(Boolean)
        .join(", ")}
      leading={<FolderIcon unavailable={unavailable} waiting={status === "needsYou"} />}
      label={<html.span style={[textStyles.rowTitle, styles.name]}>{name}</html.span>}
      description={
        location === undefined && detail === undefined ? undefined : (
          <Text size="base" tone="secondary" tabular style={styles.path}>
            {detail === undefined ? null : (
              <html.span
                style={unavailable ? textTones.secondaryLabel : textTones[runStateTones[status]]}
              >
                {detail}
              </html.span>
            )}
            {detail !== undefined && location !== undefined ? " · " : null}
            {location}
          </Text>
        )
      }
      meta={
        meta === undefined ? undefined : (
          <Text size="sm" tone="tertiary" tabular style={styles.stamp}>
            {meta}
          </Text>
        )
      }
      trailing={<Disclosure />}
      separator={!last}
    />
  );
}

function ProjectListState({ projects }: { projects: Projects }) {
  const theme = useTheme();
  const lost = useHostPresentation((shown) => !awaitingHost(shown.status));
  if (lost && (projects.kind !== "ready" || projects.all.length === 0)) {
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
              <Inset start="composer" end="composer">
                <html.div style={styles.summary}>
                  <html.div style={styles.location}>
                    <Glyph name="folder.fill" size="activity" tone="link" />
                    <Text size="base" tone="secondary" tabular style={styles.fullPath}>
                      {project.path}
                    </Text>
                  </html.div>
                  {project.exists ? null : (
                    <Text size="base" tone="secondary" tabular style={styles.fullPath}>
                      This folder cannot start a chat right now.
                    </Text>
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
