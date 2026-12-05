import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { css, html } from "react-strict-dom";
import { sessionMark } from "@nyte-ai/plugin/client/presentation";
import { useSecondClock } from "../computers/second-clock.ts";
import { GlassButton } from "../ui/glass-button.tsx";
import { Bar } from "../ui/layout.tsx";
import { runState, runStateTones } from "../ui/run-state.ts";
import type { RunState } from "../ui/run-state.ts";
import { StatusGlyph } from "../ui/status-glyph.tsx";
import { space, textStyles, textTones } from "../ui/theme.ts";
import { useActiveChat } from "./active-chat.tsx";
import { agentStatus, running as runs, spokenStatus } from "./agent-status.ts";

/**
 * Where a subagent's composer would be: how it stands and for how long, Stop while it runs, and
 * the way back to the chat that started it.
 */
export function SubagentBar({
  running,
  stopping,
  onOpenParent,
  onStop,
}: {
  running: boolean;
  stopping: boolean;
  onOpenParent: () => void;
  onStop: () => void;
}) {
  const insets = useSafeAreaInsets();
  const active = useActiveChat();
  const row = active.row;
  const known: RunState =
    row === undefined ? (running ? "working" : "finished") : runState(sessionMark(row));
  const state = !active.chat.fresh && runs(known) ? "stale" : known;
  const now = useSecondClock(runs(state));
  const status = agentStatus({ child: row, state, now });

  return (
    <View style={{ paddingBottom: insets.bottom }}>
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
        {running ? (
          <GlassButton
            label={stopping ? "Stopping…" : "Stop"}
            systemImage="stop.fill"
            disabled={stopping}
            onPress={onStop}
          />
        ) : null}
        <GlassButton label="Open Parent" systemImage="arrow.up.backward" onPress={onOpenParent} />
      </Bar>
    </View>
  );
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
