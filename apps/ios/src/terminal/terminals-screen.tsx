import { Link } from "expo-router";
import { ScrollView, StyleSheet, View } from "react-native";
import { Stack } from "expo-router/stack";
import { css, html } from "react-strict-dom";
import type { TerminalsTerminal } from "@nyte-ai/sdk/server";
import { formatTimeAgo } from "@nyte-ai/sdk/view";
import { folderLabel, projectName, useProjects } from "../composer/projects.ts";
import { useHost } from "../computers/host-context.tsx";
import { Glyph } from "../ui/glyph.tsx";
import { Inset, ReadingColumn, useScrollLayout } from "../ui/layout.tsx";
import { Loader } from "../ui/loader.tsx";
import { Row } from "../ui/row.tsx";
import { runStateTones } from "../ui/run-state.ts";
import { useClockValue } from "../ui/second-clock.ts";
import { StatusGlyph } from "../ui/status-glyph.tsx";
import { SwipeActions } from "../ui/swipe-actions.tsx";
import { iconSizes, space, swipeTints, textStyles, textTones, useTheme } from "../ui/theme.ts";
import { Unavailable } from "../ui/unavailable.tsx";
import { useTerminalActions, useTerminals } from "./terminal-actions.ts";
import type { TerminalActions } from "./terminal-actions.ts";
import { startedByAgent, terminalState, terminalTitle, terminalsIn } from "./terminal-list.ts";
import type { TerminalScope } from "./terminal-list.ts";
import { Text } from "@nyte-ai/ui/text";

const MINUTE = 60_000;

/**
 * A folder's or a chat's terminals, live from `terminals.watch`, running ones first. A row opens
 * its terminal; hold or swipe it to stop a running one, rerun an exited shell or close a shell.
 * New Terminal starts a shell in `folder`, for the chat in a chat's list, and opens it.
 */
export function TerminalsScreen({
  scope,
  folder,
}: {
  scope: TerminalScope;
  /** Where New Terminal starts: the chat's folder; a folder's list starts in the folder itself. */
  folder: string | undefined;
}) {
  const theme = useTheme();
  const host = useHost().host.name;
  const feed = useTerminals();
  const projects = useProjects();
  const actions = useTerminalActions();
  const now = useClockValue(true, (time) => time - (time % MINUTE));
  const scroll = useScrollLayout({ header: "automatic", extraTop: space.gutter });
  const workspaces = projects.kind === "ready" ? projects.all : [];
  const workspace =
    scope.kind === "folder" ? workspaces.find((item) => item.id === scope.workspace) : undefined;
  const cwd = scope.kind === "folder" ? workspace?.path : folder;
  const canStart = cwd !== undefined && (workspace === undefined || workspace.exists);
  const start = () => {
    if (cwd !== undefined) {
      actions.start(scope.kind === "chat" ? { folder: cwd, chat: scope.chat } : { folder: cwd });
    }
  };
  const rows =
    feed.status === "ready" && (scope.kind === "chat" || projects.kind === "ready")
      ? terminalsIn(feed.data.terminals, scope, workspaces)
      : undefined;

  const body = (() => {
    if (feed.status === "error") {
      return (
        <Unavailable
          title="Couldn’t load terminals"
          description={feed.message}
          systemImage="exclamationmark.triangle"
        />
      );
    }

    if (rows === undefined) {
      return (
        <View
          style={frame.loading}
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel="Loading terminals"
        >
          <Loader size={iconSizes.row} color={theme.secondaryLabel} />
        </View>
      );
    }

    if (rows.length === 0) {
      return (
        <Unavailable
          title="No terminals"
          description={`Start a shell on ${host} here.`}
          systemImage="apple.terminal"
          actions={
            canStart ? [{ label: "New Terminal", prominent: true, onPress: start }] : undefined
          }
        />
      );
    }

    return rows.map((terminal, index) => (
      <TerminalRow
        key={terminal.id}
        terminal={terminal}
        root={cwd}
        now={now}
        actions={actions}
        last={index === rows.length - 1}
      />
    ));
  })();

  return (
    <>
      <Stack.Screen
        options={{
          title:
            scope.kind === "folder" && workspace !== undefined
              ? `${projectName(workspace)} Terminals`
              : "Terminals",
        }}
      />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button
          icon="plus"
          accessibilityLabel="New Terminal"
          disabled={!canStart || actions.starting}
          onPress={start}
        >
          New Terminal
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <ReadingColumn>
        <ScrollView
          style={frame.fill}
          contentContainerStyle={scroll.contentContainerStyle}
          contentInsetAdjustmentBehavior={scroll.contentInsetAdjustmentBehavior}
          automaticallyAdjustsScrollIndicatorInsets={
            scroll.automaticallyAdjustsScrollIndicatorInsets
          }
          scrollIndicatorInsets={scroll.scrollIndicatorInsets}
        >
          {cwd === undefined ? null : (
            <Inset>
              <html.div style={styles.location}>
                <Glyph name="folder.fill" size="activity" tone="link" />
                <Text size="base" tone="secondary" tabular style={styles.path}>
                  {cwd}
                </Text>
              </html.div>
            </Inset>
          )}
          {rows === undefined || rows.length === 0 ? (
            <View style={frame.centered}>{body}</View>
          ) : (
            body
          )}
        </ScrollView>
      </ReadingColumn>
    </>
  );
}

function TerminalRow({
  terminal,
  root,
  now,
  actions,
  last,
}: {
  terminal: TerminalsTerminal;
  root: string | undefined;
  now: number;
  actions: TerminalActions;
  last: boolean;
}) {
  const state = terminalState(terminal);
  const title = terminalTitle(terminal);
  const where = terminal.folder === root ? undefined : folderLabel(terminal.folder).name;
  const detail = [startedByAgent(terminal) ? "Agent job" : undefined, where]
    .filter(Boolean)
    .join(" · ");
  const time = formatTimeAgo(terminal.started_at * 1000, now);
  const swipe = swipeFor(terminal, actions);

  const row = (
    <Row
      href={`/terminal/${terminal.id}`}
      menu={terminalMenu(terminal, actions)}
      accessibilityLabel={[title, state.label, detail, time].filter(Boolean).join(", ")}
      size="double"
      separator={!last}
      leading={<StatusGlyph status={state.status} />}
      label={<html.span style={[textStyles.rowTitle, styles.title]}>{title}</html.span>}
      description={
        <Text size="base" tone="secondary" tabular style={styles.title}>
          <html.span style={textTones[runStateTones[state.status]]}>{state.label}</html.span>
          {detail === "" ? null : ` · ${detail}`}
        </Text>
      }
      meta={
        <Text size="sm" tone="tertiary" tabular style={styles.stamp}>
          {time}
        </Text>
      }
    />
  );

  return swipe === undefined ? row : <SwipeActions trailing={swipe}>{row}</SwipeActions>;
}

function swipeFor(terminal: TerminalsTerminal, actions: TerminalActions) {
  if (terminal.exit === undefined) {
    return {
      label: "Stop",
      icon: "stop.fill",
      tint: swipeTints.destructive,
      ink: swipeTints.destructiveInk,
      run: () => actions.stop(terminal),
    } as const;
  }

  if (startedByAgent(terminal)) return undefined;

  return {
    label: "Close",
    icon: "xmark",
    tint: swipeTints.destructive,
    ink: swipeTints.destructiveInk,
    run: () => actions.close(terminal),
  } as const;
}

// WARNING: a function, not a component: `Link` keeps only a child whose type is exactly `Link.Menu`.
function terminalMenu(terminal: TerminalsTerminal, actions: TerminalActions) {
  const job = startedByAgent(terminal);
  const running = terminal.exit === undefined;

  return (
    <Link.Menu>
      {running ? (
        <Link.MenuAction icon="stop.circle" onPress={() => actions.stop(terminal)}>
          Stop
        </Link.MenuAction>
      ) : null}
      {!running && !job ? (
        <Link.MenuAction icon="arrow.clockwise" onPress={() => actions.rerun(terminal)}>
          Rerun
        </Link.MenuAction>
      ) : null}
      {job ? null : (
        <Link.MenuAction icon="xmark.circle" destructive onPress={() => actions.close(terminal)}>
          Close Terminal
        </Link.MenuAction>
      )}
    </Link.Menu>
  );
}

const frame = StyleSheet.create({
  fill: { flex: 1 },
  centered: { flexGrow: 1, alignItems: "center", justifyContent: "center" },
  loading: { minHeight: space.empty * 2, alignItems: "center", justifyContent: "center" },
});

const styles = css.create({
  location: {
    display: "flex",
    flexDirection: "row",
    gap: space.control,
    alignItems: "center",
    paddingBottom: space.gutter,
  },
  path: { margin: 0, minWidth: 0, flexShrink: 1 },
  title: { lineClamp: 1, textAlign: "start" },
  stamp: { flexShrink: 0, textAlign: "end" },
});
