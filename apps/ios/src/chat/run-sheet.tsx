import { StyleSheet, View } from "react-native";
import { router, useIsFocused } from "expo-router";
import { Stack } from "expo-router/stack";
import { LegendList } from "@legendapp/list/react-native";
import { css, html } from "react-strict-dom";
import { useTurnsFeed, useWorkFeed } from "@nyte-ai/sdk/react";
import type { FeedState } from "@nyte-ai/sdk/react";
import type { ChatsRunView, ChatsWorkChange, IdChat, IdEntry } from "@nyte-ai/sdk/server";
import {
  failureNotice,
  retryLabel,
  runComparison,
  runFailure,
  runIsActive,
  runSpan,
  runState,
  secondsUntil,
  turnParts,
  waitingLabel,
} from "@nyte-ai/sdk/view";
import type { TurnPart } from "@nyte-ai/sdk/view";
import { useConnection, useHostUnavailable } from "../computers/host-context.tsx";
import { DEVICE } from "../ui/device.ts";
import { GlassButton } from "../ui/glass-button.tsx";
import { Inset, Screen, useScrollLayout } from "../ui/layout.tsx";
import { Loader } from "../ui/loader.tsx";
import { runStateTones } from "../ui/run-state.ts";
import { useSecondClock } from "../ui/second-clock.ts";
import { StatusGlyph } from "../ui/status-glyph.tsx";
import { iconSizes, space, textStyles, textTones, useTheme } from "../ui/theme.ts";
import { Unavailable } from "../ui/unavailable.tsx";
import { agentStatus, runAgentState, running, spokenStatus } from "./agent-status.ts";
import { useChildTasks, useStopRun } from "./chat-tasks.tsx";
import { ChatFolder } from "./reply-links.tsx";
import { RunSheetRow } from "./run-sheet-row.tsx";
import type { RunSheetScope } from "./run-sheet-row.tsx";
import { stopLabel } from "./subagent-bar.tsx";
import { Text } from "@nyte-ai/ui/text";

const STEP_ESTIMATE = 48;

const NOTHING_WAITS: ReadonlySet<string> = new Set();

const UNRESPONSIVE_NOTE = "Not responding. Stop again to force it.";

type RunSheetLoad =
  | { kind: "content"; parts: readonly TurnPart[] }
  | { kind: "loading" }
  | { kind: "unavailable"; title: string; description: string };

export function RunSheetScreen({ chat, turn }: { chat: IdChat; turn: IdEntry }) {
  const connection = useConnection();
  const turns = useTurnsFeed(connection, chat, 0, { brief: true });
  const work = useWorkFeed(connection, chat, turn);
  const { agents, frozen } = useChildTasks(chat);
  const snapshot = turns.status === "ready" ? turns.data : undefined;
  const info = snapshot?.turns.find((entry) => entry.id === turn);
  const run =
    info === undefined ? undefined : snapshot?.runs.find((entry) => entry.id === info.run);
  const away = useHostUnavailable();
  const load = runSheetLoad(work, run, info?.answer?.id, away);
  const live = run !== undefined && runIsActive(run) && !frozen;
  const stop = useStopRun();
  const control = live ? stop.control(run) : "stop";
  const scope: RunSheetScope = {
    chat,
    folder: snapshot?.chat.folder,
    comparison: run === undefined ? undefined : runComparison(run),
    agents,
    frozen,
  };

  return (
    <ChatFolder value={scope.folder}>
      <Screen
        top={load.kind === "content" ? "under-header" : "inset"}
        centered={load.kind !== "content"}
        background="transparent"
        bottom={load.kind === "content" ? "none" : "inset"}
        dock={
          <View pointerEvents="box-none" style={frame.dock}>
            {load.kind === "content" && live ? (
              <GlassButton
                label={stopLabel(control, "Stop Agent")}
                systemImage="stop.fill"
                size="target"
                tone="danger"
                disabled={control === "stopping"}
                onPress={() => stop.stop(chat, run)}
              />
            ) : null}
          </View>
        }
      >
        <Stack.Screen options={{ title: "Activity" }} />
        <Stack.Toolbar placement="left">
          <Stack.Toolbar.Button
            icon="xmark"
            accessibilityLabel="Close"
            onPress={() => router.back()}
          />
        </Stack.Toolbar>
        {load.kind === "content" ? (
          <RunSteps parts={load.parts} run={run} live={live} scope={scope} />
        ) : (
          <RunSheetPlaceholder load={load} />
        )}
      </Screen>
    </ChatFolder>
  );
}

function RunSteps({
  parts,
  run,
  live,
  scope,
}: {
  parts: readonly TurnPart[];
  run: ChatsRunView | undefined;
  live: boolean;
  scope: RunSheetScope;
}) {
  const scroll = useScrollLayout({ header: "automatic", extraBottom: space.turn, fill: false });

  return (
    <LegendList
      data={parts}
      ListHeaderComponent={
        run === undefined ? undefined : (
          <Inset start="sheet" end="sheet">
            <RunStatus run={run} frozen={scope.frozen} />
          </Inset>
        )
      }
      ListEmptyComponent={
        <Inset start="sheet" end="sheet">
          <html.div style={styles.empty}>
            <Text size="base" tone="secondary" tabular>
              {live ? "No steps yet" : "No steps recorded"}
            </Text>
          </html.div>
        </Inset>
      }
      keyExtractor={(part) => part.id}
      getItemType={(part) => part.kind}
      extraData={scope}
      estimatedItemSize={STEP_ESTIMATE}
      recycleItems={false}
      contentInsetAdjustmentBehavior={scroll.contentInsetAdjustmentBehavior}
      automaticallyAdjustsScrollIndicatorInsets={scroll.automaticallyAdjustsScrollIndicatorInsets}
      scrollIndicatorInsets={scroll.scrollIndicatorInsets}
      keyboardShouldPersistTaps="handled"
      style={{ flex: 1 }}
      contentContainerStyle={scroll.contentContainerStyle}
      renderItem={({ item }) => (
        <Inset start="sheet" end="sheet">
          <RunSheetRow part={item} scope={scope} />
        </Inset>
      )}
    />
  );
}

function runSheetLoad(
  work: FeedState<ChatsWorkChange>,
  run: ChatsRunView | undefined,
  answer: IdEntry | undefined,
  away: string | undefined,
): RunSheetLoad {
  if (work.status === "ready") {
    const live = work.data.live;

    return {
      kind: "content",
      parts: turnParts({
        steps: work.data.steps,
        live: live !== undefined && (run === undefined || live.run === run.id) ? live.items : [],
        answer,
        run: runState(run),
      }).filter((part) => part.kind !== "canvas"),
    };
  }

  if (away !== undefined) {
    return { kind: "unavailable", title: `Not saved on this ${DEVICE}`, description: away };
  }

  if (work.status === "error") {
    return {
      kind: "unavailable",
      title: "Not in this chat",
      description: "This work is no longer in the chat.",
    };
  }

  return { kind: "loading" };
}

function RunStatus({ run, frozen }: { run: ChatsRunView; frozen: boolean }) {
  const focused = useIsFocused();
  const state = runAgentState(run, frozen);
  const retry = state === "retrying" ? run.retry : undefined;
  const now = useSecondClock(focused && running(state));
  const status = agentStatus({ state, ...runSpan(run), now });
  const failure = runFailure(run);
  const note =
    retry !== undefined
      ? retryLabel(retry, secondsUntil(retry.until, now))
      : failure !== undefined
        ? failureNotice(failure).text
        : run.status === "unresponsive"
          ? UNRESPONSIVE_NOTE
          : runIsActive(run)
            ? waitingLabel(run.waiting, NOTHING_WAITS)
            : run.status === "stopped"
              ? run.error
              : undefined;

  return (
    <html.div
      style={styles.status}
      aria-label={[spokenStatus(status), note].filter(Boolean).join(", ")}
    >
      <StatusGlyph status={state} size="status" />
      <html.div style={styles.statusText}>
        <html.span style={[textStyles.content, textTones.secondaryLabel]}>
          <html.span style={textTones[runStateTones[state]]}>{status.word}</html.span>
          {status.rest}
        </html.span>
        {note === undefined ? null : (
          <Text size="base" tone="secondary" tabular>
            {note}
          </Text>
        )}
      </html.div>
    </html.div>
  );
}

function RunSheetPlaceholder({ load }: { load: Exclude<RunSheetLoad, { kind: "content" }> }) {
  const theme = useTheme();

  return (
    <html.div style={styles.centered}>
      {load.kind === "loading" ? (
        <Loader size={iconSizes.row} color={theme.secondaryLabel} />
      ) : (
        <Unavailable title={load.title} description={load.description} />
      )}
    </html.div>
  );
}

const frame = StyleSheet.create({ dock: { alignItems: "center" } });

const styles = css.create({
  empty: { display: "flex", justifyContent: "center", paddingBlock: space.turn },
  status: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.glyphLabel,
    paddingBlock: space.control,
  },
  statusText: { display: "flex", flexDirection: "column", flexShrink: 1, minWidth: 0 },
  centered: {
    display: "flex",
    flexDirection: "column",
    height: "100%",
    justifyContent: "center",
    alignItems: "stretch",
  },
});
