import { useState } from "react";
import { Pressable, View } from "react-native";
import { Link, useIsFocused } from "expo-router";
import { css, html } from "react-strict-dom";
import type { ToolPart } from "@nyte-ai/sdk/view";
import { Glyph } from "../ui/glyph.tsx";
import { Inset } from "../ui/layout.tsx";
import { Disclosure } from "../ui/row.tsx";
import { runStateTones } from "../ui/run-state.ts";
import { StatusGlyph } from "../ui/status-glyph.tsx";
import { opacities, sizes, space, textStyles, textTones } from "../ui/theme.ts";
import { useActivityElapsed } from "./activity-timing.ts";
import {
  agentStatus,
  callAgent,
  finishedWords,
  running,
  settled,
  spokenStatus,
} from "./agent-status.ts";
import type { Agent } from "./agent-status.ts";
import { useChatTasks } from "./chat-tasks.tsx";
import { Text } from "@nyte-ai/ui/text";

/**
 * Subagents this chat started together, from the calls that started them. Each one still working,
 * waiting on the person or failed has its own row; finished ones fold into one line that opens to
 * them, once there are two.
 */
export function AgentGroup({ calls }: { calls: readonly ToolPart[] }) {
  const tasks = useChatTasks();
  const [open, setOpen] = useState(false);
  const agents = calls.map((call) => callAgent(call, tasks.agents, tasks.frozen));
  const done = agents.filter((agent) => settled(agent.state));
  const folds = agents.length > 1 && done.length > 1;
  const going = folds ? agents.filter((agent) => !settled(agent.state)) : agents;

  return (
    <Inset start="composer" end="composer">
      <html.div style={styles.group}>
        {going.map((agent) => (
          <AgentRow key={agent.id} agent={agent} />
        ))}
        {folds ? (
          <FinishedLine
            label={finishedWords(done.length, done.length === agents.length)}
            open={open}
            onToggle={() => setOpen(!open)}
          />
        ) : null}
        {folds && open ? done.map((agent) => <AgentRow key={agent.id} agent={agent} />) : null}
      </html.div>
    </Inset>
  );
}

/** One subagent: its state's mark, its title, and how it stands. It opens the subagent's chat. */
export function AgentRow({ agent }: { agent: Agent }) {
  const shown = useIsFocused();
  const startedAt = running(agent.state) ? agent.startedAt : undefined;
  const elapsed = useActivityElapsed(shown ? startedAt : undefined);
  const status = agentStatus({
    state: agent.state,
    startedAt: agent.startedAt,
    endedAt: agent.endedAt,
    now: (startedAt ?? 0) + elapsed,
    minutes: true,
  });
  const label = `${agent.title}, ${spokenStatus(status)}`;
  const body = (pressed: boolean) => (
    <html.div style={[styles.row, pressed && styles.pressed]}>
      <html.div style={styles.mark}>
        <StatusGlyph status={agent.state} size="activity" />
      </html.div>
      <html.div style={styles.text}>
        <html.span style={[textStyles.cardButton, styles.title]}>{agent.title}</html.span>
        <Text size="base" tone="secondary" tabular style={styles.status}>
          <html.span style={textTones[runStateTones[agent.state]]}>{status.word}</html.span>
          {status.rest}
        </Text>
      </html.div>
      {agent.child === undefined ? null : <Disclosure />}
    </html.div>
  );

  if (agent.child === undefined) {
    return (
      <View accessible accessibilityLabel={label}>
        {body(false)}
      </View>
    );
  }

  return (
    <Link href={`/chat/${agent.child}`} asChild>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={label}
        accessibilityHint="Opens its chat"
      >
        {({ pressed }) => body(pressed)}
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
