import { useWindowDimensions, View } from "react-native";
import { router, useIsFocused } from "expo-router";
import { css, html } from "react-strict-dom";
import type { ChatsRunView, IdChat } from "@nyte-ai/sdk/server";
import { runIsActive, runSpan } from "@nyte-ai/sdk/view";
import type { StopControl } from "@nyte-ai/sdk/view";
import { useHostLive } from "../computers/host-context.tsx";
import { useSecondClock } from "../ui/second-clock.ts";
import { GlassButton } from "../ui/glass-button.tsx";
import { Bar } from "../ui/layout.tsx";
import { runStateTones } from "../ui/run-state.ts";
import { StatusGlyph } from "../ui/status-glyph.tsx";
import { space, textStyles, textTones } from "../ui/theme.ts";
import { agentStatus, runAgentState, running, spokenStatus } from "./agent-status.ts";
import { useStopRun } from "./chat-tasks.tsx";

const STATUS_WIDTH = 88;

export function SubagentBar({
  chat,
  parent,
  run,
}: {
  chat: IdChat;
  parent: IdChat;
  run: ChatsRunView | undefined;
}) {
  const focused = useIsFocused();
  const frozen = !useHostLive();
  const { fontScale } = useWindowDimensions();
  const minWidth = STATUS_WIDTH * fontScale;
  const state = runAgentState(run, frozen);
  const now = useSecondClock(focused && running(state));
  const status = agentStatus({
    state,
    ...(run === undefined ? { startedAt: undefined, endedAt: undefined } : runSpan(run)),
    now,
  });
  const stop = useStopRun();
  const going = run !== undefined && runIsActive(run);
  const control = going ? stop.control(run) : "stop";

  return (
    <Bar>
      <View accessible accessibilityLabel={spokenStatus(status)} style={{ flex: 1, minWidth }}>
        <html.div style={styles.status}>
          <StatusGlyph status={state} size="status" />
          <html.span style={[textStyles.content, textTones.secondaryLabel, styles.words]}>
            <html.span style={textTones[runStateTones[state]]}>{status.word}</html.span>
            {status.rest}
          </html.span>
        </html.div>
      </View>
      {going ? (
        <GlassButton
          label={stopLabel(control)}
          systemImage="stop.fill"
          disabled={control === "stopping"}
          onPress={() => stop.stop(chat, run)}
        />
      ) : null}
      <GlassButton
        label={fontScale > 2 ? "Parent" : "Open Parent"}
        systemImage="arrow.up.backward"
        onPress={() => router.dismissTo(`/chat/${parent}`)}
      />
    </Bar>
  );
}

export function stopLabel(control: StopControl, idle = "Stop"): string {
  switch (control) {
    case "stop":
      return idle;
    case "stopping":
      return "Stopping…";
    case "force":
      return "Force Stop";
    default: {
      const exhaustive: never = control;

      return exhaustive;
    }
  }
}

const styles = css.create({
  status: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.glyphLabel,
    minWidth: 0,
  },
  words: { flexShrink: 1, minWidth: 0, lineClamp: 2, textAlign: "start" },
});
