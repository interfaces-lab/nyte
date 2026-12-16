import { Keyboard } from "react-native";
import { router, useIsFocused } from "expo-router";
import { Button, Image, Menu, Section, Text } from "@expo/ui/swift-ui";
import { tint } from "@expo/ui/swift-ui/modifiers";
import { taskCounts } from "@nyte-ai/sdk/view";
import { useClockValue } from "../ui/second-clock.ts";
import { GlassButton } from "../ui/glass-button.tsx";
import { runStateSymbols } from "../ui/run-state.ts";
import { useTheme } from "../ui/theme.ts";
import type { Theme } from "../ui/theme.ts";
import {
  agentStatus,
  childAgent,
  countWords,
  finishedWords,
  settled,
  spelledStatus,
} from "./agent-status.ts";
import type { Agent } from "./agent-status.ts";
import { useChatTasks } from "./chat-tasks.tsx";

const AGENT_SYMBOL = "sparkles";

const MINUTE = 60_000;

/**
 * The dock's pill while subagents run: how many need the person and how many work, as
 * "1 needs you · 2 working". It turns the needs-you colour while one waits on the person. Its menu
 * lists those that need the person, then those working, each with its state and time, then any
 * that failed; finished ones fold into a submenu. Hidden while none runs.
 */
export function AgentsPill() {
  const theme = useTheme();
  const focused = useIsFocused();
  const tasks = useChatTasks().agents;
  const agents = tasks.map((task) => ({ task, agent: childAgent(task, false) }));
  const going = agents.filter(({ agent }) => !settled(agent.state) && agent.state !== "failed");
  const now = useClockValue(focused && going.length > 0, (time) => time - (time % MINUTE));

  if (going.length === 0) return null;
  const counts = taskCounts(going.map(({ task }) => task));
  const words = countWords(counts);
  const shown = (keep: (agent: Agent) => boolean) =>
    agents.flatMap(({ agent }) => (keep(agent) ? [agentItem(agent, now, theme)] : []));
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
