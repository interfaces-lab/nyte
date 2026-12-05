import { Keyboard } from "react-native";
import { router } from "expo-router";
import { Button, Image, Menu, Section, Text } from "@expo/ui/swift-ui";
import { tint } from "@expo/ui/swift-ui/modifiers";
import { sessionMark, sessionTitle } from "@nyte-ai/plugin/client/presentation";
import type { SessionInfo } from "@nyte-ai/sdk";
import { useSecondClock } from "../computers/second-clock.ts";
import { GlassButton } from "../ui/glass-button.tsx";
import { runState, runStateSymbols } from "../ui/run-state.ts";
import type { RunState } from "../ui/run-state.ts";
import { useTheme } from "../ui/theme.ts";
import type { Theme } from "../ui/theme.ts";
import { useActiveChat } from "./active-chat.tsx";
import {
  agentCounts,
  agentStatus,
  countWords,
  finishedWords,
  settled,
  spelledStatus,
} from "./agent-status.ts";

const AGENT_SYMBOL = "sparkles";

/**
 * The dock's pill while subagents run: how many need the person and how many work, as
 * "1 needs you · 2 working". It turns the needs-you colour while one waits on the person. Its menu
 * lists those that need the person, then those working, each with its state and time, then any
 * that failed; finished ones fold into a submenu. Hidden while none runs.
 */
export function AgentsPill() {
  const theme = useTheme();
  const children = useActiveChat().children;
  const states = children.map((child) => ({ child, state: runState(sessionMark(child)) }));
  const going = states.filter((agent) => !settled(agent.state) && agent.state !== "failed");
  const now = useSecondClock(going.length > 0);

  if (going.length === 0) return null;
  const counts = agentCounts(going.map((agent) => agent.child));
  const words = countWords(counts);
  const needsYou = going.filter((agent) => agent.state === "needsYou");
  const working = going.filter((agent) => agent.state !== "needsYou");
  const failed = states.filter((agent) => agent.state === "failed");
  const finished = states.filter((agent) => settled(agent.state));

  return (
    <GlassButton
      label={words.join(" · ")}
      accessibilityLabel={`Subagents: ${words.join(", ")}`}
      systemImage={counts.needsYou > 0 ? runStateSymbols.needsYou : AGENT_SYMBOL}
      prominent={counts.needsYou > 0}
      tint={theme.needsYou}
      menu={
        <>
          {needsYou.length === 0 ? null : (
            <Section title="Needs You">
              {needsYou.map((agent) => agentItem(agent, now, theme))}
            </Section>
          )}
          {working.length === 0 ? null : (
            <Section title="Working">
              {working.map((agent) => agentItem(agent, now, theme))}
            </Section>
          )}
          {failed.length === 0 ? null : (
            <Section title="Failed">{failed.map((agent) => agentItem(agent, now, theme))}</Section>
          )}
          {finished.length === 0 ? null : (
            <Menu
              label={finishedWords(finished.length, true)}
              systemImage={runStateSymbols.finished}
            >
              {finished.map((agent) => agentItem(agent, now, theme))}
            </Menu>
          )}
        </>
      }
    />
  );
}

function agentItem(
  { child, state }: { child: SessionInfo; state: RunState },
  now: number,
  theme: Theme,
) {
  const status = agentStatus({ child, state, now, minutes: true });
  const title = sessionTitle(child);

  return (
    <Button
      key={child.id}
      modifiers={[tint(theme.label)]}
      onPress={() => {
        Keyboard.dismiss();
        router.push(`/chat/${child.id}`);
      }}
    >
      <Text>{title}</Text>
      <Text>{spelledStatus(status)}</Text>
      <Image systemName={runStateSymbols[state]} />
    </Button>
  );
}
