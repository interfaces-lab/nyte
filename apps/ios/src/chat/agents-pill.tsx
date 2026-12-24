import { Keyboard } from "react-native";
import { router, useIsFocused } from "expo-router";
import { Button, Image, Menu, Section, Text } from "@expo/ui/swift-ui";
import { disabled, tint } from "@expo/ui/swift-ui/modifiers";
import { taskCounts } from "@nyte-ai/sdk/view";
import type { SubagentTask } from "@nyte-ai/sdk/view";
import { useClockValue } from "../ui/second-clock.ts";
import { GlassButton } from "../ui/glass-button.tsx";
import { runStateSymbols } from "../ui/run-state.ts";
import { useTheme } from "../ui/theme.ts";
import type { Theme } from "../ui/theme.ts";
import {
  agentStatus,
  countWords,
  finishedWords,
  settled,
  spelledStatus,
  taskAgent,
} from "./agent-status.ts";
import type { Agent } from "./agent-status.ts";
import { useChatTasks, useStopTask } from "./chat-tasks.tsx";

const AGENT_SYMBOL = "sparkles";

const MINUTE = 60_000;

export function AgentsPill() {
  const theme = useTheme();
  const focused = useIsFocused();
  const tasks = useChatTasks().agents;
  const stop = useStopTask();
  const agents = tasks.map((task) => ({ task, agent: taskAgent(task, false) }));
  const going = agents.filter(({ agent }) => !settled(agent.state) && agent.state !== "failed");
  const now = useClockValue(focused && going.length > 0, (time) => time - (time % MINUTE));

  if (going.length === 0) return null;
  const counts = taskCounts(going.map(({ task }) => task));
  const words = countWords(counts);
  const shown = (keep: (agent: Agent) => boolean) =>
    agents.flatMap(({ task, agent }) => {
      if (!keep(agent)) return [];

      return task.kind === "child"
        ? [agentItem(agent, now, theme)]
        : [workflowItem(task, agent, now, stop)];
    });
  const needsYou = shown((agent) => agent.state === "needsYou");
  const working = shown((agent) => agent.state === "working" || agent.state === "retrying");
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
          {working.length === 0 ? null : <Section title="Working">{working}</Section>}
          {failed.length === 0 ? null : <Section title="Failed">{failed}</Section>}
          {finished.length === 0 ? null : (
            <Menu
              label={finishedWords(finished.length, true)}
              systemImage={runStateSymbols.finished}
            >
              {finished}
            </Menu>
          )}
        </>
      }
    />
  );
}

function agentItem(agent: Agent, now: number, theme: Theme) {
  const status = agentStatus({ ...agent, now, minutes: true });

  return (
    <Button
      key={agent.id}
      modifiers={[tint(theme.label)]}
      onPress={() => {
        Keyboard.dismiss();
        router.push(`/chat/${agent.id}`);
      }}
    >
      <Text>{agent.title}</Text>
      <Text>{spelledStatus(status)}</Text>
      <Image systemName={runStateSymbols[agent.state]} />
    </Button>
  );
}

function workflowItem(task: SubagentTask, agent: Agent, now: number, stop: (task: string) => void) {
  return (
    <Button
      key={task.id}
      role={task.live ? "destructive" : undefined}
      modifiers={[disabled(!task.live)]}
      onPress={() => stop(task.id)}
    >
      <Text>{agent.title}</Text>
      <Text>{task.note ?? spelledStatus(agentStatus({ ...agent, now }))}</Text>
      <Image systemName={task.live ? "stop.circle" : runStateSymbols[agent.state]} />
    </Button>
  );
}
