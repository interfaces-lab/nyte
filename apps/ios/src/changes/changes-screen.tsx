import { useState } from "react";
import type { ReactElement } from "react";
import type { RefreshControlProps } from "react-native";
import { RefreshControl, ScrollView, SectionList } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { Stack } from "expo-router/stack";
import { css, html } from "react-strict-dom";
import { Host, Picker, Text } from "@expo/ui/swift-ui";
import { controlSize, pickerStyle, tag } from "@expo/ui/swift-ui/modifiers";
import { readHunks } from "@nyte-ai/schema";
import type { Hunk } from "@nyte-ai/schema";
import { SdkError } from "@nyte-ai/sdk";
import type { FileStatus, PatchEntry, PatchSet, SessionId } from "@nyte-ai/sdk";
import type { ClientConnection } from "@nyte-ai/sdk/client";
import { describeHostError } from "../computers/connection.ts";
import { useHost } from "../computers/host-context.tsx";
import { useRemoteChat } from "../chat/remote-chat.ts";
import { Button } from "../ui/button.tsx";
import { EmptyState } from "../ui/empty-state.tsx";
import { Gutter } from "../ui/layout.tsx";
import { Loader } from "../ui/loader.tsx";
import { navigationMenuAction } from "../ui/navigation-menu.tsx";
import { Lane } from "../ui/row.tsx";
import { toast } from "../ui/toast.tsx";
import { useOpenOnMac } from "../remote/open-on-mac.tsx";
import {
  diffLayout,
  glyphs,
  layout,
  space,
  textStyles,
  textTones,
  tokens,
  useTheme,
} from "../ui/theme.ts";
import { FileRow } from "./file-row.tsx";
import type { FileChoice } from "./file-row.tsx";
import { canQuickLook, quickLookHostFile } from "./quick-look.ts";
import { changedFiles } from "./turn-changes.ts";

type Source = "agent" | "mac" | "uncommitted";

const SOURCES: readonly { source: Source; label: string }[] = [
  { source: "agent", label: "Agent Edits" },
  { source: "mac", label: "These Files" },
  { source: "uncommitted", label: "All Changes" },
];

type Line =
  | { kind: "hunk"; text: string }
  | { kind: "context" | "added" | "removed"; number: number; text: string };

type TextPatch = Extract<PatchEntry, { kind: "text" }>;

interface FileSection {
  key: string;
  path: string;
  status: FileStatus;
  added: number;
  removed: number;
  detail: string | undefined;
  hunks: readonly Hunk[];
  lineCount: number;
}

interface ChangedFile {
  path: string;
  status: FileStatus;
  added: number;
  removed: number;
}

interface UncommittedGroup {
  title: string;
  data: readonly ChangedFile[];
}

type Body =
  | { kind: "loading" }
  | { kind: "failed"; message: string; retry: () => void }
  | { kind: "empty"; description: string }
  | { kind: "diff"; sections: FileSection[]; refresh?: () => Promise<unknown> }
  | { kind: "uncommitted"; groups: UncommittedGroup[] };

const AGENT_EMPTY: Body = { kind: "empty", description: "The agent hasn’t edited any files." };

const LINE_LIMIT = 400;

type FileView = "collapsed" | "head" | "whole";

function displayLines(hunks: readonly Hunk[], limit: number): Line[] {
  const out: Line[] = [];

  for (const hunk of hunks) {
    if (out.length === limit) return out;

    out.push({
      kind: "hunk",
      text: `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@${
        hunk.header === null || hunk.header === "" ? "" : ` ${hunk.header}`
      }`,
    });
    let oldLine = hunk.oldStart;
    let newLine = hunk.newStart;

    for (const { kind, text } of hunk.lines) {
      if (out.length === limit) return out;

      if (kind === "add") {
        out.push({ kind: "added", number: newLine, text });
        newLine += 1;
      } else if (kind === "remove") {
        out.push({ kind: "removed", number: oldLine, text });
        oldLine += 1;
      } else {
        out.push({ kind: "context", number: newLine, text });
        oldLine += 1;
        newLine += 1;
      }
    }
  }

  return out;
}

function fileSection(file: TextPatch, detail: string | undefined): FileSection {
  const hunks = readHunks(file.patch);

  return {
    key: file.path + (detail ?? ""),
    path: file.path,
    status: file.status,
    added: file.added,
    removed: file.removed,
    detail,
    hunks,
    lineCount: hunks.reduce((count, hunk) => count + hunk.lines.length + 1, 0),
  };
}

async function textPatches(stream: AsyncIterable<PatchSet>): Promise<TextPatch[]> {
  let last: PatchSet | undefined;

  for await (const set of stream) last = set;

  return [...(last?.entries.values() ?? [])].flatMap((entry) =>
    entry.kind === "text" ? [entry] : [],
  );
}

function agentSections(perRun: readonly TextPatch[][]): FileSection[] {
  const edits = new Map<string, TextPatch[]>();

  for (const file of perRun.flat()) edits.set(file.path, [...(edits.get(file.path) ?? []), file]);

  return [...edits.values()].flatMap((group) =>
    group.map((file, index) =>
      fileSection(
        file,
        group.length > 1 ? `Edit ${String(index + 1)} of ${String(group.length)}` : undefined,
      ),
    ),
  );
}

export function ChangesScreen({
  client,
  sessionId,
  initialPath,
  initialSource,
}: {
  client: ClientConnection;
  sessionId: SessionId;
  initialPath: string | undefined;
  initialSource: Source | undefined;
}) {
  const { connection, newerHost } = useHost();
  const [source, setSource] = useState<Source>(initialSource ?? "agent");
  const [views, setViews] = useState<ReadonlyMap<string, FileView>>(new Map());
  const [previewing, setPreviewing] = useState<string>();
  const mac = useOpenOnMac("file.open");
  const chat = useRemoteChat(client, sessionId);
  const host = connection.name;
  const workspaceId = chat.info?.workspace;

  const runs = (chat.state?.turns ?? []).flatMap((turn) =>
    turn.run !== null && changedFiles(turn) ? [turn.run] : [],
  );

  const conversationPaths = (chat.state?.changes ?? []).map((change) => change.path);

  const agentQuery = useQuery({
    queryKey: ["run-patches", sessionId, runs],
    enabled: source === "agent" && workspaceId !== undefined,
    queryFn: async () => {
      if (workspaceId === undefined) return [];
      const workspace = client.workspace(workspaceId);
      const perRun: TextPatch[][] = [];

      for (const run of runs) {
        const changed = await workspace.changes({ kind: "run", run });
        const paths = changed.files.map((file) => file.path);
        perRun.push(await textPatches(workspace.patches({ kind: "run", run }, paths)));
      }

      return perRun;
    },
  });

  const git = async () => {
    if (workspaceId === undefined) throw new Error("This conversation's folder isn't known yet.");
    const capability = await client.workspace(workspaceId).git();

    if (capability.kind !== "available") throw new Error(capability.reason);

    return capability.api;
  };

  const macDiffsQuery = useQuery({
    queryKey: ["mac-diffs", sessionId, conversationPaths],
    enabled: source === "mac" && workspaceId !== undefined,
    queryFn: async () => {
      const api = await git();
      const scope = { kind: "worktree" } as const;

      const paths =
        conversationPaths.length > 0
          ? conversationPaths
          : (await api.changes(scope)).files.map((change) => change.path);

      return textPatches(api.patches(scope, paths));
    },
  });

  const snapshotQuery = useQuery({
    queryKey: ["vcs-snapshot", sessionId],
    enabled: source === "uncommitted" && workspaceId !== undefined,
    queryFn: async () => (await git()).status(),
  });

  const failed = (error: unknown, retry: () => Promise<unknown>): Body => ({
    kind: "failed",
    message: describeHostError(error, newerHost),
    retry: () => void retry(),
  });

  const body = ((): Body => {
    if (source === "agent") {
      if (chat.state === undefined) return { kind: "loading" };

      if (runs.length === 0) return AGENT_EMPTY;

      if (agentQuery.status === "pending") return { kind: "loading" };

      if (agentQuery.status === "error") return failed(agentQuery.error, agentQuery.refetch);

      const sections = agentSections(agentQuery.data);

      return sections.length === 0 ? AGENT_EMPTY : { kind: "diff", sections };
    }

    if (source === "mac") {
      if (macDiffsQuery.status === "pending") return { kind: "loading" };

      const { error, refetch } = macDiffsQuery;

      if (macDiffsQuery.status === "error") return failed(error, refetch);

      return macDiffsQuery.data.length === 0
        ? {
            kind: "empty",
            description: `These files have no changes on ${host} now. They may have been committed or undone.`,
          }
        : {
            kind: "diff",
            sections: macDiffsQuery.data.map((file) => fileSection(file, undefined)),
            refresh: macDiffsQuery.refetch,
          };
    }

    if (snapshotQuery.status === "pending") return { kind: "loading" };

    if (snapshotQuery.status === "error") return failed(snapshotQuery.error, snapshotQuery.refetch);

    const snapshot = snapshotQuery.data;

    const groups: UncommittedGroup[] =
      snapshot.kind === "repository"
        ? [
            { title: "Staged", data: snapshot.staged },
            { title: "Unstaged", data: snapshot.unstaged },
            {
              title: "Untracked",
              data: snapshot.untracked.map((path) => ({
                path,
                status: "untracked" as const,
                added: 0,
                removed: 0,
              })),
            },
          ].filter((group) => group.data.length > 0)
        : [];

    return groups.length === 0
      ? { kind: "empty", description: `Nothing has changed on ${host} since the last commit.` }
      : { kind: "uncommitted", groups };
  })();

  const header = (
    <ChangesHeader
      source={source}
      caption={
        source === "agent"
          ? "Files each agent run changed, by edit tools and commands alike."
          : source === "mac"
            ? `Current changes on ${host} for these files. Can include edits made outside this chat.`
            : `Every file changed on ${host} since the last commit.`
      }
      onSource={setSource}
    />
  );

  const preview = (path: string) => {
    if (workspaceId === undefined || previewing !== undefined) return;
    setPreviewing(path);
    void quickLookHostFile(client, workspaceId, path)
      .catch((cause: unknown) =>
        toast.error(
          `Couldn’t preview ${path.split("/").findLast(Boolean) ?? path}`,
          cause instanceof Error && !(cause instanceof SdkError)
            ? cause.message
            : describeHostError(cause, newerHost),
        ),
      )
      .finally(() => setPreviewing(undefined));
  };

  const choices = (file: { path: string; status: FileStatus }): FileChoice[] =>
    workspaceId === undefined || file.status === "deleted"
      ? []
      : [
          ...(canQuickLook ? [{ label: "Quick Look", run: () => preview(file.path) }] : []),
          ...(mac === undefined
            ? []
            : [
                {
                  label: `Open on ${mac.name}`,
                  run: () =>
                    mac.open(async () => {
                      const { target } = await client.workspace(workspaceId).info();

                      if (!("path" in target)) throw new Error(`This folder isn’t on ${mac.name}.`);

                      return { path: `${target.path.replace(/\/+$/u, "")}/${file.path}` };
                    }),
                },
              ]),
        ];

  const fileMenu = { choices, previewing };

  const sectionCount = body.kind === "diff" ? body.sections.length : 0;

  const readView = (section: FileSection): FileView =>
    views.get(section.key) ??
    (sectionCount > 3 && section.path !== initialPath ? "collapsed" : "head");

  return (
    <>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel="More">
          {navigationMenuAction({
            href: `/review/${sessionId}`,
            icon: "checklist",
            children: "Review Changes",
          })}
        </Stack.Toolbar.Menu>
      </Stack.Toolbar>
      {body.kind === "diff" ? (
        <DiffSections
          header={header}
          sections={body.sections}
          readView={readView}
          onSetView={(key, view) => setViews((current) => new Map(current).set(key, view))}
          refresh={body.refresh}
          fileMenu={fileMenu}
        />
      ) : body.kind === "uncommitted" ? (
        <UncommittedList header={header} groups={body.groups} fileMenu={fileMenu} />
      ) : (
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ flexGrow: 1 }}
        >
          {header}
          <html.div style={styles.state}>
            {body.kind === "loading" ? (
              <Reading host={host} />
            ) : body.kind === "failed" ? (
              <EmptyState title="Couldn’t load changes" description={body.message}>
                <Button label="Retry" variant="secondary" size="compact" onPress={body.retry} />
              </EmptyState>
            ) : (
              <EmptyState title="No changes" description={body.description} />
            )}
          </html.div>
        </ScrollView>
      )}
    </>
  );
}

function ChangesHeader({
  source,
  caption,
  onSource,
}: {
  source: Source;
  caption: string;
  onSource: (source: Source) => void;
}) {
  return (
    <Gutter>
      <html.div style={styles.header}>
        <html.h1 style={[textStyles.sheetTitle, styles.flat]}>Changed Files</html.h1>
        <Host matchContents={{ vertical: true }}>
          <Picker
            selection={source}
            onSelectionChange={onSource}
            modifiers={[pickerStyle("segmented"), controlSize("large")]}
          >
            {SOURCES.map((entry) => (
              <Text key={entry.source} modifiers={[tag(entry.source)]}>
                {entry.label}
              </Text>
            ))}
          </Picker>
        </Host>
        <html.p style={[textStyles.meta, styles.flat]}>{caption}</html.p>
      </html.div>
    </Gutter>
  );
}

function Reading({ host }: { host: string }) {
  const theme = useTheme();

  return (
    <html.div role="status" style={styles.reading}>
      <Loader size={glyphs.status} color={theme.secondaryLabel} />
      <html.span style={[textStyles.content, textTones.secondary]}>
        {`Reading changes from ${host}…`}
      </html.span>
    </html.div>
  );
}

function PullToRefresh({
  refresh,
  ...props
}: Omit<RefreshControlProps, "refreshing" | "onRefresh"> & { refresh: () => Promise<unknown> }) {
  const theme = useTheme();
  const [pulling, setPulling] = useState(false);

  return (
    <RefreshControl
      {...props}
      tintColor={theme.secondaryLabel}
      refreshing={pulling}
      onRefresh={() => {
        setPulling(true);
        void refresh().finally(() => setPulling(false));
      }}
    />
  );
}

interface FileMenu {
  choices: (file: { path: string; status: FileStatus }) => FileChoice[];
  previewing: string | undefined;
}

function DiffSections({
  header,
  sections,
  readView,
  onSetView,
  refresh,
  fileMenu,
}: {
  header: ReactElement;
  sections: FileSection[];
  readView: (section: FileSection) => FileView;
  onSetView: (key: string, view: FileView) => void;
  refresh: (() => Promise<unknown>) | undefined;
  fileMenu: FileMenu;
}) {
  const visibleSections = sections.map((section) => {
    const view = readView(section);

    return {
      ...section,
      data:
        view === "collapsed"
          ? []
          : displayLines(section.hunks, view === "head" ? LINE_LIMIT : Number.POSITIVE_INFINITY),
    };
  });

  const lastKey = sections.at(-1)?.key;

  return (
    <Lane kind="list">
      <SectionList<Line, FileSection>
        sections={visibleSections}
        contentInsetAdjustmentBehavior="automatic"
        ListHeaderComponent={header}
        keyExtractor={(item: Line, index: number) =>
          item.kind === "hunk"
            ? `hunk-${String(index)}-${item.text}`
            : `${String(index)}-${item.kind}`
        }
        stickySectionHeadersEnabled
        refreshControl={refresh === undefined ? undefined : <PullToRefresh refresh={refresh} />}
        renderSectionHeader={({ section }) => {
          const collapsed = readView(section) === "collapsed";

          return (
            <html.div style={styles.sticky}>
              <FileRow
                path={section.path}
                status={section.status}
                added={section.added}
                removed={section.removed}
                detail={section.detail}
                expanded={!collapsed}
                last={collapsed && section.key === lastKey}
                choices={fileMenu.choices(section)}
                busy={fileMenu.previewing === section.path}
                onPress={() => onSetView(section.key, collapsed ? "head" : "collapsed")}
              />
            </html.div>
          );
        }}
        renderSectionFooter={({ section }) => {
          const hidden = section.lineCount - LINE_LIMIT;

          if (readView(section) !== "head" || hidden <= 0) return null;

          return (
            <Gutter align="center">
              <html.div style={styles.more}>
                <Button
                  label={`Show ${String(hidden)} more ${hidden === 1 ? "line" : "lines"}`}
                  variant="secondary"
                  size="compact"
                  onPress={() => onSetView(section.key, "whole")}
                />
              </html.div>
            </Gutter>
          );
        }}
        renderItem={({ item }) => <DiffLine line={item} />}
      />
    </Lane>
  );
}

function DiffLine({ line }: { line: Line }) {
  if (line.kind === "hunk") {
    return (
      <html.div style={[styles.line, styles.hunk]}>
        <html.div style={styles.number} />
        <html.span style={[textStyles.code, textTones.link, styles.code]}>{line.text}</html.span>
      </html.div>
    );
  }

  const tone =
    line.kind === "added"
      ? textTones.added
      : line.kind === "removed"
        ? textTones.removed
        : textTones.tertiary;

  return (
    <html.div
      style={[
        styles.line,
        line.kind === "added" && styles.addedLine,
        line.kind === "removed" && styles.removedLine,
      ]}
    >
      <html.span style={[textStyles.code, tone, styles.number, styles.numeral]}>
        {String(line.number)}
      </html.span>
      <html.span style={[textStyles.code, tone, styles.sign]}>
        {line.kind === "added" ? "+" : line.kind === "removed" ? "\u2212" : " "}
      </html.span>
      <html.span style={[textStyles.code, styles.code]}>{line.text}</html.span>
    </html.div>
  );
}

function UncommittedList({
  header,
  groups,
  fileMenu,
}: {
  header: ReactElement;
  groups: UncommittedGroup[];
  fileMenu: FileMenu;
}) {
  return (
    <Lane kind="list">
      <SectionList<ChangedFile, UncommittedGroup>
        sections={groups}
        contentInsetAdjustmentBehavior="automatic"
        ListHeaderComponent={header}
        keyExtractor={(file: ChangedFile) => file.path}
        stickySectionHeadersEnabled={false}
        renderSectionHeader={({ section }) => (
          <SectionHeader title={section.title} count={section.data.length} />
        )}
        renderItem={({ item, index, section }) => (
          <FileRow
            path={item.path}
            status={item.status}
            added={item.added}
            removed={item.removed}
            last={index === section.data.length - 1}
            choices={fileMenu.choices(item)}
            busy={fileMenu.previewing === item.path}
          />
        )}
      />
    </Lane>
  );
}

function SectionHeader({ title, count }: { title: string; count: number }) {
  return (
    <Gutter start="inset" end="inset">
      <html.div style={styles.sectionHeader}>
        <html.span style={textStyles.meta}>{title}</html.span>
        <html.span style={textStyles.meta}>{String(count)}</html.span>
      </html.div>
    </Gutter>
  );
}

const styles = css.create({
  header: {
    display: "flex",
    flexDirection: "column",
    gap: space.slot,
    paddingTop: space.hairline,
    paddingBottom: space.slot,
  },
  flat: { margin: 0, textAlign: "start" },
  state: {
    display: "flex",
    flexDirection: "column",
    flexGrow: 1,
    justifyContent: "center",
  },
  reading: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: layout.controlGap,
    paddingBlock: space.empty,
  },
  sticky: { backgroundColor: tokens.paper },
  more: { paddingBlock: space.control },
  line: { display: "flex", flexDirection: "row", alignItems: "flex-start" },
  hunk: {
    columnGap: diffLayout.hunkGap,
    paddingBlock: space.hairline,
    backgroundColor: tokens.hunkHeader,
  },
  addedLine: { backgroundColor: tokens.addedLine },
  removedLine: { backgroundColor: tokens.removedLine },
  number: { width: diffLayout.lineNumber, flexShrink: 0 },
  numeral: { textAlign: "end", fontVariant: "tabular-nums" },
  sign: { width: diffLayout.sign, flexShrink: 0, textAlign: "center" },
  code: { flexGrow: 1, flexShrink: 1, minWidth: 0, whiteSpace: "pre-wrap", textAlign: "start" },
  sectionHeader: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingTop: diffLayout.sectionTop,
    paddingBottom: space.hairline,
  },
});
