import { useState } from "react";
import { Pressable } from "react-native";
import { Link } from "expo-router";
import { css, html } from "react-strict-dom";
import { SUBAGENT_TITLE } from "@nyte-ai/plugin/client/presentation";
import type { SessionId, SessionInfo } from "@nyte-ai/sdk";
import { useHost } from "../computers/host-context.tsx";
import { useChatRead } from "../computers/live.ts";
import { useSecondClock } from "../computers/second-clock.ts";
import { Glyph } from "../ui/glyph.tsx";
import { Inset } from "../ui/layout.tsx";
import { Disclosure } from "../ui/row.tsx";
import { runStateTones } from "../ui/run-state.ts";
import type { RunState } from "../ui/run-state.ts";
import { StatusGlyph } from "../ui/status-glyph.tsx";
import { opacities, sizes, space, textStyles, textTones } from "../ui/theme.ts";
import { useActiveChat } from "./active-chat.tsx";
import {
  agentState,
  agentStatus,
  finishedWords,
  running,
  settled,
  spokenStatus,
} from "./agent-status.ts";
import type { AgentEntry, AgentsRow } from "./transcript.ts";
import { liveDoing } from "./work-words.ts";

/** A subagent as a row draws it: the call that started it, its session row once read, and its state. */
export interface Agent {
  readonly entry: AgentEntry;
  readonly child: SessionInfo | undefined;
  readonly state: RunState;
}

/**
 * Subagents this chat started together. Each one still working, waiting on the person or failed
 * has its own row; finished ones fold into one line that opens to them, once there are two.
 */
export function AgentGroup({ row }: { row: AgentsRow }) {
  const chat = useActiveChat();
  const frozen = !chat.chat.fresh;
  const [open, setOpen] = useState(false);

  const agents = row.agents.map((entry): Agent => {
    const child = chat.children.find((candidate) => candidate.id === entry.child);

    return { entry, child, state: agentState(child, entry, frozen) };
  });

  const done = agents.filter((agent) => settled(agent.state));
  const folds = agents.length > 1 && done.length > 1;
  const going = folds ? agents.filter((agent) => !settled(agent.state)) : agents;

  return (
    <Inset>
      <html.div style={styles.group}>
        {going.map((agent) => (
          <AgentRow key={agent.entry.id} agent={agent} />
        ))}
        {folds ? (
          <FinishedLine
            label={finishedWords(done.length, done.length === agents.length)}
            open={open}
            onToggle={() => setOpen(!open)}
          />
        ) : null}
        {folds && open
          ? done.map((agent) => <AgentRow key={agent.entry.id} agent={agent} />)
          : null}
      </html.div>
    </Inset>
  );
}

/** One subagent: its state's mark, its title, and how it stands. It opens the subagent's chat. */
export function AgentRow({ agent }: { agent: Agent }) {
  const live = running(agent.state);
  const now = useSecondClock(live);
  const doing = useLiveDoing(live ? agent.entry.child : undefined);
  const title = agent.child?.name ?? agent.entry.title ?? SUBAGENT_TITLE;
  const status = agentStatus({ child: agent.child, state: agent.state, now, doing });

  return (
    <Link href={`/chat/${agent.entry.child}`} asChild>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={`${title}, ${spokenStatus(status)}`}
        accessibilityHint="Opens its chat"
      >
        {({ pressed }) => (
          <html.div style={[styles.row, pressed && styles.pressed]}>
            <html.div style={styles.mark}>
              <StatusGlyph status={agent.state} size="activity" />
            </html.div>
            <html.div style={styles.text}>
              <html.span style={[textStyles.cardButton, styles.title]}>{title}</html.span>
              <html.span style={[textStyles.meta, styles.status]}>
                <html.span style={textTones[runStateTones[agent.state]]}>{status.word}</html.span>
                {status.rest}
              </html.span>
            </html.div>
            <Disclosure />
          </html.div>
        )}
      </Pressable>
    </Link>
  );
}

function FinishedLine({
  label,
  open,
  onToggle,
}: {
  label: string;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ expanded: open }}
      onPress={onToggle}
    >
      {({ pressed }) => (
        <html.div style={[styles.row, pressed && styles.pressed]}>
          <html.div style={styles.mark}>
            <StatusGlyph status="finished" size="activity" />
          </html.div>
          <html.span style={[textStyles.content, textTones.secondaryLabel, styles.fold]}>
            {label}
          </html.span>
          <Glyph name={open ? "chevron.up" : "chevron.down"} size="chevron" tone="tertiaryLabel" />
        </html.div>
      )}
    </Pressable>
  );
}

function useLiveDoing(session: SessionId | undefined): string | undefined {
  const read = useChatRead(useHost().client, session, undefined);

  return read !== undefined && "view" in read ? liveDoing(read.view) : undefined;
}

const styles = css.create({
  group: { display: "flex", flexDirection: "column" },
  row: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.slot,
    minHeight: sizes.target,
    paddingBlock: space.tight,
  },
  pressed: { opacity: opacities.pressed },
  mark: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    width: sizes.glyphSlot,
  },
  text: { display: "flex", flexDirection: "column", flexGrow: 1, flexShrink: 1, minWidth: 0 },
  title: { lineClamp: 2, textAlign: "start" },
  status: { lineClamp: 1, textAlign: "start" },
  fold: { flexGrow: 1, flexShrink: 1, minWidth: 0, textAlign: "start" },
});
