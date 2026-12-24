import { Keyboard } from "react-native";
import { router, useIsFocused } from "expo-router";
import { Button, Image, Menu, Section, Text } from "@expo/ui/swift-ui";
import { disabled, tint } from "@expo/ui/swift-ui/modifiers";
import { taskCounts } from "@nyte-ai/sdk/view";
import { useClockValue } from "../ui/second-clock.ts";
import { GlassButton } from "../ui/glass-button.tsx";
import { runStateSymbols } from "../ui/run-state.ts";
import { useTheme } from "../ui/theme.ts";
import {
  agentStatus,
  countWords,
  finishedWords,
  running,
  settled,
  spelledStatus,
  taskAgent,
} from "./agent-status.ts";
import type { Agent, AgentTask } from "./agent-status.ts";
import { useChatTasks, useStopTasks } from "./chat-tasks.tsx";

const AGENT_SYMBOL = "sparkles";

const MINUTE = 60_000;

export function AgentsPill() {
  const theme = useTheme();
  const focused = useIsFocused();
  const { agents: tasks, frozen } = useChatTasks();
  const { stopping, stop } = useStopTasks();
  const agents = tasks.map((task) => ({ task, agent: taskAgent(task, frozen) }));
  const going = agents.filter(({ agent }) => !settled(agent.state) && agent.state !== "failed");
  const clocked = focused && going.some(({ agent }) => running(agent.state));
  const now = useClockValue(clocked, (time) => time - (time % MINUTE));

  if (going.length === 0) return null;
  const counts = taskCounts(going.map(({ task }) => task));
  const words = countWords(counts, frozen);
  const stoppable = tasks.filter((task) => task.live && !stopping.has(task.id));
  const children = stoppable.filter((task) => task.kind === "child");

  const row = (task: AgentTask, agent: Agent) => {
    const status = stopping.has(task.id)
      ? "Stopping…"
      : ((task.kind === "subagent" && !frozen ? task.note : undefined) ??
        spelledStatus(agentStatus({ ...agent, now, minutes: true })));
    const label = (
      <>
        <Text>{agent.title}</Text>
        <Text>{status}</Text>
        <Image systemName={runStateSymbols[agent.state]} />
      </>
    );

    if (task.kind === "child") {
      return (
        <Button
          key={task.id}
          modifiers={[tint(theme.label)]}
          onPress={() => {
            Keyboard.dismiss();
            router.push(`/chat/${task.id}`);
          }}
        >
          {label}
        </Button>
      );
    }

    if (!stoppable.includes(task)) {
      return (
        <Button key={task.id} modifiers={[disabled(true)]} onPress={() => undefined}>
          {label}
        </Button>
      );
    }

    return (
      <Menu key={task.id} label={label} modifiers={[tint(theme.label)]}>
        <Button
          // oxlint-disable-next-line jsx-a11y/aria-role -- a SwiftUI ButtonRole, not an ARIA role
          role="destructive"
          label="Stop Workflow"
          systemImage="stop.circle"
          onPress={() => stop([task])}
        />
      </Menu>
    );
  };
  const shown = (keep: (agent: Agent) => boolean) =>
    agents.flatMap(({ task, agent }) => (keep(agent) ? [row(task, agent)] : []));
  const needsYou = shown((agent) => agent.state === "needsYou");
  const working = shown((agent) => running(agent.state) || agent.state === "stale");
  const failed = shown((agent) => agent.state === "failed");
  const finished = shown((agent) => settled(agent.state));

  return (
    <GlassButton
      label={words.join(" · ")}
      accessibilityLabel={`Subagents: ${words.join(", ")}`}
      systemImage={counts.waiting > 0 ? runStateSymbols.needsYou : AGENT_SYMBOL}
      prominent={counts.waiting > 0}
      tint={theme.needsYou}
      menu={
        <>
          {needsYou.length === 0 ? null : <Section title="Needs You">{needsYou}</Section>}
          {working.length === 0 ? null : (
            <Section title={frozen ? "Last Seen Working" : "Working"}>{working}</Section>
          )}
          {failed.length === 0 ? null : <Section title="Failed">{failed}</Section>}
          {finished.length === 0 ? null : (
            <Menu
              label={finishedWords(finished.length, true)}
              systemImage={runStateSymbols.finished}
            >
              {finished}
            </Menu>
          )}
          {children.length === 0 ? null : (
            <Menu label="Stop Subagent" systemImage="stop.circle">
              {children.map((task) => (
                <Button
                  key={task.id}
                  // oxlint-disable-next-line jsx-a11y/aria-role -- a SwiftUI ButtonRole, not an ARIA role
                  role="destructive"
                  label={taskAgent(task, frozen).title}
                  onPress={() => stop([task])}
                />
              ))}
            </Menu>
          )}
          {stoppable.length < 2 ? null : (
            <Button
              // oxlint-disable-next-line jsx-a11y/aria-role -- a SwiftUI ButtonRole, not an ARIA role
              role="destructive"
              label="Stop All"
              systemImage="stop.fill"
              onPress={() => stop(stoppable)}
            />
          )}
        </>
      }
    />
  );
}
