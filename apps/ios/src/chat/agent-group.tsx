import { useState } from "react";
import { Pressable, View } from "react-native";
import { Link, useIsFocused } from "expo-router";
import { css, html } from "react-strict-dom";
import type { ToolPart } from "@nyte-ai/sdk/view";
import { Card } from "../ui/card.tsx";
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
import { BlockRow } from "./block-row.tsx";
import { useChatTasks } from "./chat-tasks.tsx";
import { Text } from "@nyte-ai/ui/text";

export function AgentGroup({ calls }: { calls: readonly ToolPart[] }) {
  const tasks = useChatTasks();
  const [open, setOpen] = useState(false);
  const agents = calls.map((call) => callAgent(call, tasks.agents, tasks.frozen));
  const done = agents.filter((agent) => settled(agent.state));
  const folds = agents.length > 1 && done.length > 1;
  const going = folds ? agents.filter((agent) => !settled(agent.state)) : agents;
  const unfolded = folds && open ? done : [];

  return (
    <Inset>
      <Card tone="block" inset="none">
        <html.div style={styles.group}>
          {going.map((agent, index) => (
            <AgentRow
              key={agent.id}
              agent={agent}
              lane="card"
              ruled={folds || index < going.length - 1}
            />
          ))}
          {folds ? (
            <FinishedLine
              label={finishedWords(done.length, done.length === agents.length)}
              open={open}
              onToggle={() => setOpen(!open)}
            />
          ) : null}
          {unfolded.map((agent, index) => (
            <AgentRow
              key={agent.id}
              agent={agent}
              lane="card"
              ruled={index < unfolded.length - 1}
            />
          ))}
        </html.div>
      </Card>
    </Inset>
  );
}

export function AgentRow({
  agent,
  lane,
  ruled = false,
}: {
  agent: Agent;
  lane: "card" | "steps";
  ruled?: boolean;
}) {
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
  const mark = <StatusGlyph status={agent.state} size="activity" />;
  const trailing = agent.child === undefined ? null : <Disclosure />;
  const text = (
    <>
      <html.span style={[textStyles.cardButton, styles.title]}>{agent.title}</html.span>
      <Text size="base" tone="secondary" tabular style={styles.status}>
        <html.span style={textTones[runStateTones[agent.state]]}>{status.word}</html.span>
        {status.rest}
      </Text>
    </>
  );
  const body = (pressed: boolean) =>
    lane === "card" ? (
      <BlockRow mark={mark} trailing={trailing} ruled={ruled} pressed={pressed}>
        {text}
      </BlockRow>
    ) : (
      <html.div style={[styles.step, pressed && styles.pressed]}>
        {mark}
        <html.div style={styles.text}>{text}</html.div>
        {trailing}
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
        <BlockRow
          mark={<StatusGlyph status="finished" size="activity" />}
          trailing={
            <Glyph
              name={open ? "chevron.up" : "chevron.down"}
              size="chevron"
              tone="tertiaryLabel"
            />
          }
          ruled={open}
          pressed={pressed}
        >
          <html.span style={[textStyles.content, textTones.secondaryLabel, styles.fold]}>
            {label}
          </html.span>
        </BlockRow>
      )}
    </Pressable>
  );
}

const styles = css.create({
  group: { display: "flex", flexDirection: "column", paddingBlock: space.tight },
  step: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.control,
    minHeight: sizes.target,
    paddingBlock: space.tight,
  },
  pressed: { opacity: opacities.pressed },
  text: { display: "flex", flexDirection: "column", flexGrow: 1, flexShrink: 1, minWidth: 0 },
  title: { lineClamp: 2, textAlign: "start" },
  status: { lineClamp: 1, textAlign: "start" },
  fold: { textAlign: "start" },
});
