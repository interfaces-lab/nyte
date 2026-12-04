import { Pressable } from "react-native";
import { Link } from "expo-router";
import { css, html } from "react-strict-dom";
import { formatWholeDuration, sessionMark, toolStatus } from "@nyte-ai/plugin/client/presentation";
import type { ToolTone } from "@nyte-ai/plugin/client/presentation";
import type { SessionInfo } from "@nyte-ai/sdk";
import { Glyph } from "../ui/glyph.tsx";
import { Inset } from "../ui/layout.tsx";
import { runState, runStateTones } from "../ui/status-glyph.tsx";
import type { RunState } from "../ui/status-glyph.tsx";
import { opacities, space, textStyles, textTones } from "../ui/theme.ts";
import { useActiveChat } from "./active-chat.tsx";
import type { ToolStep, TranscriptRow } from "./transcript.ts";
import { lineHitSlop, transcript } from "./transcript-sizes.ts";

type AgentRow = Extract<TranscriptRow, { kind: "agent" }>;

/** A subagent this chat started, as one inline link line that opens its chat. */
export function AgentLink({ row }: { row: AgentRow }) {
  const active = useActiveChat();
  const child = active.children.find((candidate) => candidate.id === row.child);
  const name = child?.name ?? row.delegate.title ?? "Subagent";
  const state = agentState(child, row.step, !active.chat.fresh);
  const detail = child === undefined ? undefined : agentDetail(child, state);

  return (
    <Inset>
      <Link href={`/chat/${row.child}`} asChild>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={[name, STATE_WORDS[state], detail].filter(Boolean).join(", ")}
          hitSlop={lineHitSlop}
        >
          {({ pressed }) => (
            <html.div style={[styles.line, pressed && styles.pressed]}>
              <Glyph name="diamond" size="chip" tone="link" />
              <html.span style={[textStyles.content, textTones.secondaryLabel, styles.text]}>
                <html.span style={textTones.link}>{name}</html.span>
                {" · "}
                <html.span style={textTones[runStateTones[state]]}>{STATE_WORDS[state]}</html.span>
                {detail === undefined ? null : ` · ${detail}`}
              </html.span>
            </html.div>
          )}
        </Pressable>
      </Link>
    </Inset>
  );
}

/** How a subagent stands, in the word its link line shows. */
export const STATE_WORDS = {
  working: "Working",
  retrying: "Retrying",
  needsYou: "Needs an answer",
  failed: "Failed",
  finished: "Finished",
  neutral: "Stopped",
  stale: "Last seen working",
} as const satisfies Record<RunState, string>;

const TOOL_STATES = {
  running: "working",
  attention: "needsYou",
  failure: "failed",
  stopped: "neutral",
  success: "finished",
} as const satisfies Record<ToolTone, RunState>;

/** The child's own row decides; before it is read, the delegate call's status stands in. */
export function agentState(
  child: SessionInfo | undefined,
  step: ToolStep,
  frozen: boolean,
): RunState {
  const state =
    child === undefined ? TOOL_STATES[toolStatus(step).tone] : runState(sessionMark(child));

  return frozen && (state === "working" || state === "retrying") ? "stale" : state;
}

function agentDetail(child: SessionInfo, state: RunState): string | undefined {
  if (state !== "finished") return undefined;

  return formatWholeDuration(child.lastActivityAt - child.createdAt);
}

const styles = css.create({
  line: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.glyphLabel,
    minHeight: transcript.line,
    paddingBlock: space.tight,
  },
  pressed: { opacity: opacities.pressed },
  text: { flexShrink: 1, minWidth: 0, textAlign: "start" },
});
