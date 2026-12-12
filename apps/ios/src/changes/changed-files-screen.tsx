import { useState } from "react";
import { ScrollView } from "react-native";
import { Stack } from "expo-router/stack";
import { css, html } from "react-strict-dom";
import { Host } from "@expo/ui";
import { Picker, Text } from "@expo/ui/swift-ui";
import { controlSize, pickerStyle, tag } from "@expo/ui/swift-ui/modifiers";
import type { SessionId } from "@nyte-ai/sdk";
import { Inset } from "../ui/layout.tsx";
import { Loader } from "../ui/loader.tsx";
import { Unavailable } from "../ui/unavailable.tsx";
import { iconSizes, space, textStyles, textTones, useTheme } from "../ui/theme.ts";
import { FileActionsContext, useFileActions } from "./file-actions.ts";
import { FileDiffList } from "./file-diff-list.tsx";
import type { MergeAction } from "./merge-request.ts";
import { useChangedFiles } from "./use-changed-files.ts";
import type { ChangesSource, ChangesView } from "./use-changed-files.ts";

const SOURCES: readonly {
  readonly source: ChangesSource;
  readonly label: string;
  readonly caption: (host: string) => string;
}[] = [
  {
    source: "agent",
    label: "Agent Edits",
    caption: () => "Files each agent run changed, by edit tools and commands alike.",
  },
  {
    source: "mac",
    label: "On Mac",
    caption: (host) =>
      `Current changes on ${host} for these files. Can include edits made outside this chat.`,
  },
  {
    source: "all",
    label: "All Changes",
    caption: (host) => `Every file changed on ${host} since the last commit.`,
  },
];

/** A chat's changed files with their diffs, from the agent's runs or from the Mac now. */
export function ChangedFilesScreen({
  sessionId,
  initialPath,
}: {
  sessionId: SessionId;
  initialPath: string | undefined;
}) {
  const [source, setSource] = useState<ChangesSource>("agent");
  const changes = useChangedFiles(sessionId, source);
  const actions = useFileActions(changes.workspace);
  const view = changes.view;

  const header = (
    <ChangesHeader
      source={source}
      caption={captionFor(source, changes.host)}
      updated={view.kind === "files" ? view.updated : undefined}
      onSource={setSource}
    />
  );

  return (
    <FileActionsContext value={actions}>
      <MergeButton merge={changes.merge} />
      {view.kind === "files" ? (
        <FileDiffList
          key={source}
          header={header}
          groups={view.groups}
          initialPath={initialPath}
          refresh={view.refresh}
        />
      ) : (
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ flexGrow: 1 }}
        >
          {header}
          <html.div style={styles.state}>
            <ChangesState view={view} host={changes.host} />
          </html.div>
        </ScrollView>
      )}
    </FileActionsContext>
  );
}

function captionFor(source: ChangesSource, host: string): string {
  return SOURCES.find((entry) => entry.source === source)?.caption(host) ?? "";
}

function MergeButton({ merge }: { merge: MergeAction }) {
  const theme = useTheme();

  return (
    <Stack.Toolbar placement="right">
      <Stack.Toolbar.Button
        variant="prominent"
        tintColor={theme.mergeAction}
        accessibilityLabel="Ask to Merge"
        hidden={merge.kind === "hidden"}
        disabled={merge.kind !== "ready"}
        onPress={merge.kind === "ready" ? merge.ask : undefined}
      >
        Ask to Merge
      </Stack.Toolbar.Button>
    </Stack.Toolbar>
  );
}

function ChangesHeader({
  source,
  caption,
  updated,
  onSource,
}: {
  source: ChangesSource;
  caption: string;
  updated: string | undefined;
  onSource: (source: ChangesSource) => void;
}) {
  return (
    <Inset>
      <html.div style={styles.header}>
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
        <html.p style={[textStyles.meta, styles.caption]}>{caption}</html.p>
        {updated === undefined ? null : (
          <html.p style={[textStyles.meta, styles.caption]}>{updated}</html.p>
        )}
      </html.div>
    </Inset>
  );
}

function ChangesState({
  view,
  host,
}: {
  view: Exclude<ChangesView, { kind: "files" }>;
  host: string;
}) {
  switch (view.kind) {
    case "loading":
      return <Reading host={host} />;
    case "failed":
      return (
        <Unavailable
          title="Couldn’t load changes"
          description={view.message}
          actions={view.retry === undefined ? [] : [{ label: "Reload", onPress: view.retry }]}
        />
      );
    case "empty":
      return <Unavailable title="No changes" description={view.description} />;
    default: {
      const exhaustive: never = view;

      return exhaustive;
    }
  }
}

function Reading({ host }: { host: string }) {
  const theme = useTheme();

  return (
    <html.div role="status" style={styles.reading}>
      <Loader size={iconSizes.status} color={theme.secondaryLabel} />
      <html.span style={[textStyles.content, textTones.secondaryLabel]}>
        {`Reading changes from ${host}\u2026`}
      </html.span>
    </html.div>
  );
}

const styles = css.create({
  header: {
    display: "flex",
    flexDirection: "column",
    gap: space.slot,
    paddingTop: space.tight,
    paddingBottom: space.slot,
  },
  caption: { margin: 0, textAlign: "start" },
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
    gap: space.control,
    paddingBlock: space.empty,
  },
});
