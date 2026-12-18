import { useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { Stack } from "expo-router/stack";
import { css, html } from "react-strict-dom";
import { Host } from "@expo/ui";
import { Picker, Text } from "@expo/ui/swift-ui";
import { controlSize, pickerStyle, tag } from "@expo/ui/swift-ui/modifiers";
import type { IdChat } from "@nyte-ai/sdk/server";
import { tidyPath } from "@nyte-ai/sdk/view";
import { useOpenWebLink } from "../chat/reply-links.tsx";
import { Inset } from "../ui/layout.tsx";
import { Loader } from "../ui/loader.tsx";
import { Unavailable } from "../ui/unavailable.tsx";
import { iconSizes, space, textStyles, textTones, useTheme } from "../ui/theme.ts";
import type { ChangesScope } from "./changes-scope.ts";
import { FileActionsContext, useFileActions } from "./file-actions.ts";
import { FileDiffList } from "./file-diff-list.tsx";
import type { MergeAction } from "./merge-request.ts";
import { usePullRequest } from "./pull-request.ts";
import type { PullRequestAction } from "./pull-request.ts";
import { useChangedFiles } from "./use-changed-files.ts";
import type { ChangesSource, ChangesView } from "./use-changed-files.ts";
import { Text as NdsText } from "@nyte-ai/ui/text";

const SOURCES: readonly {
  readonly source: ChangesSource;
  readonly label: string;
  readonly caption: (host: string, scope: ChangesScope) => string;
}[] = [
  {
    source: "agent",
    label: "Agent Edits",
    caption: (_host, scope) => AGENT_CAPTIONS[scope.kind],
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

const AGENT_CAPTIONS: Record<ChangesScope["kind"], string> = {
  chat: "Files each agent run changed, by edit tools and commands alike.",
  turn: "Files this turn changed, by edit tools and commands alike.",
  edit: "What this edit changed in the file.",
};

/**
 * A chat's changed files with their diffs: the agent's edits in `scope`, those files on the Mac
 * now, or every uncommitted change in its folder. The file at `path`, as a tool named it, starts
 * open and scrolled to.
 */
export function ChangedFilesScreen({
  chat,
  scope,
  path,
}: {
  chat: IdChat;
  scope: ChangesScope;
  path: string | undefined;
}) {
  const [source, setSource] = useState<ChangesSource>("agent");
  const changes = useChangedFiles(chat, scope, source);
  const repository = changes.git?.repository;
  const actions = useFileActions({
    folder: changes.folder,
    root: repository?.root,
    away: changes.away,
  });
  const openWebLink = useOpenWebLink();
  const pullRequest = usePullRequest({
    connection: changes.connection,
    folder: changes.folder,
    repository,
    refusal: changes.away,
    openUrl: (url) => void openWebLink(url),
  });
  const view = changes.view;
  const base = repository?.root ?? changes.folder;
  const initialPath =
    path === undefined || base === undefined ? path : tidyPath(path, base.replace(/\/+$/u, ""));

  const header = (
    <ChangesHeader
      source={source}
      caption={captionFor(source, changes.host, scope)}
      updated={view.kind === "files" ? view.updated : undefined}
      onSource={setSource}
    />
  );

  return (
    <FileActionsContext value={actions}>
      <ChangesToolbar
        merge={changes.merge}
        pullRequest={pullRequest}
        openUrl={(url) => void openWebLink(url)}
      />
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
          <View style={frame.state}>
            <html.div style={styles.state}>
              <ChangesState view={view} host={changes.host} />
            </html.div>
          </View>
        </ScrollView>
      )}
    </FileActionsContext>
  );
}

function captionFor(source: ChangesSource, host: string, scope: ChangesScope): string {
  return SOURCES.find((entry) => entry.source === source)?.caption(host, scope) ?? "";
}

function ChangesToolbar({
  merge,
  pullRequest,
  openUrl,
}: {
  merge: MergeAction;
  pullRequest: PullRequestAction;
  openUrl: (url: string) => void;
}) {
  const theme = useTheme();

  return (
    <Stack.Toolbar placement="right">
      <Stack.Toolbar.Menu
        icon="ellipsis"
        accessibilityLabel="More"
        hidden={pullRequest.kind === "hidden"}
      >
        <PullRequestItem pullRequest={pullRequest} openUrl={openUrl} />
      </Stack.Toolbar.Menu>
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

function PullRequestItem({
  pullRequest,
  openUrl,
}: {
  pullRequest: PullRequestAction;
  openUrl: (url: string) => void;
}) {
  switch (pullRequest.kind) {
    case "hidden":
      return null;
    case "open":
      return (
        <Stack.Toolbar.MenuAction
          icon="arrow.up.right.square"
          onPress={() => openUrl(pullRequest.url)}
        >
          {pullRequest.label}
        </Stack.Toolbar.MenuAction>
      );
    case "busy":
      return (
        <Stack.Toolbar.MenuAction icon="arrow.triangle.pull" disabled subtitle={"Opening\u2026"}>
          Create Pull Request
        </Stack.Toolbar.MenuAction>
      );
    case "blocked":
      return (
        <Stack.Toolbar.MenuAction icon="arrow.triangle.pull" disabled subtitle={pullRequest.reason}>
          Create Pull Request
        </Stack.Toolbar.MenuAction>
      );
    case "ready":
      return (
        <Stack.Toolbar.MenuAction icon="arrow.triangle.pull" onPress={pullRequest.create}>
          Create Pull Request…
        </Stack.Toolbar.MenuAction>
      );
    default: {
      const exhaustive: never = pullRequest;

      return exhaustive;
    }
  }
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
        <NdsText size="base" tone="secondary" tabular style={styles.caption}>
          {caption}
        </NdsText>
        {updated === undefined ? null : (
          <NdsText size="base" tone="secondary" tabular style={styles.caption}>
            {updated}
          </NdsText>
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

const frame = StyleSheet.create({
  state: { flexGrow: 1, justifyContent: "center" },
});

const styles = css.create({
  header: {
    display: "flex",
    flexDirection: "column",
    gap: space.slot,
    paddingTop: space.tight,
    paddingBottom: space.slot,
  },
  caption: { margin: 0, textAlign: "start" },
  state: { display: "flex", flexDirection: "column" },
  reading: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.control,
    paddingBlock: space.empty,
  },
});
