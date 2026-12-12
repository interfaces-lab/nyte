import { View } from "react-native";
import { router } from "expo-router";
import { css, html } from "react-strict-dom";
import { useConnectionState } from "@nyte-ai/sdk/react";
import type { ChatsRunView, IdChat } from "@nyte-ai/sdk/server";
import { runIsActive, runSpan } from "@nyte-ai/sdk/view";
import type { StopControl } from "@nyte-ai/sdk/view";
import { useConnection } from "../computers/host-context.tsx";
import { useSecondClock } from "../ui/second-clock.ts";
import { GlassButton } from "../ui/glass-button.tsx";
import { Bar } from "../ui/layout.tsx";
import { runStateTones } from "../ui/run-state.ts";
import { StatusGlyph } from "../ui/status-glyph.tsx";
import { space, textStyles, textTones } from "../ui/theme.ts";
import { agentStatus, runAgentState, running, spokenStatus } from "./agent-status.ts";
import { useStopRun } from "./chat-tasks.tsx";

/**
 * Where a subagent's composer would be: how its latest run stands and for how long, Stop while it
 * runs, and the way back to the chat that started it.
 */
export function SubagentBar({
  chat,
  parent,
  run,
}: {
  chat: IdChat;
  parent: IdChat;
  /** The chat's latest run, from `turns.watch`. */
  run: ChatsRunView | undefined;
}) {
  const frozen = useConnectionState(useConnection()).kind !== "open";
  const state = runAgentState(run, frozen);
  const now = useSecondClock(running(state));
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
      <View accessible accessibilityLabel={spokenStatus(status)} style={{ flex: 1, minWidth: 0 }}>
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
        label="Open Parent"
        systemImage="arrow.up.backward"
        onPress={() => router.dismissTo(`/chat/${parent}`)}
      />
    </Bar>
  );
}

function stopLabel(control: StopControl): string {
  switch (control) {
    case "stop":
      return "Stop";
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
