import { Keyboard } from "react-native";
import { router, useIsFocused } from "expo-router";
import { Button, Image, Section, Text } from "@expo/ui/swift-ui";
import { disabled } from "@expo/ui/swift-ui/modifiers";
import { formatWholeDuration, taskEnded } from "@nyte-ai/sdk/view";
import { useClockValue } from "../ui/second-clock.ts";
import { GlassButton } from "../ui/glass-button.tsx";
import { terminalsHref } from "../terminal/terminal-list.ts";
import { useChatStructure } from "./active-chat.tsx";
import { spelledStatus } from "./agent-status.ts";
import { useChatTasks, useStopTasks } from "./chat-tasks.tsx";

const MINUTE = 60_000;

export function TerminalsPill() {
  const { stopping, stop } = useStopTasks();
  const folder = useChatStructure().folder;
  const focused = useIsFocused();
  const tasks = useChatTasks();
  const jobs = tasks.jobs.filter((job) => !taskEnded(job.state));
  const stoppable = jobs.filter((job) => job.live && !stopping.has(job.id));
  const clocked = focused && jobs.length > 0 && !tasks.frozen;
  const now = useClockValue(clocked, (time) => time - (time % MINUTE));

  if (jobs.length === 0) return null;
  const count = `${String(jobs.length)} ${jobs.length === 1 ? "terminal" : "terminals"}`;

  return (
    <GlassButton
      label={count}
      accessibilityLabel={`Background terminals: ${count} ${tasks.frozen ? "last seen running" : "running"}`}
      systemImage="apple.terminal"
      menu={
        <>
          <Section title={tasks.frozen ? "Last Seen Running" : "Running"}>
            {jobs.map((job) => {
              const elapsed = job.startedAt === undefined ? 0 : now - job.startedAt;
              const clock =
                elapsed < MINUTE ? "" : ` · ${formatWholeDuration(elapsed - (elapsed % MINUTE))}`;
              const status = tasks.frozen
                ? "Last seen running"
                : spelledStatus({ word: "Running", rest: clock });

              if (!stoppable.includes(job)) {
                return (
                  <Button key={job.id} modifiers={[disabled(true)]} onPress={() => undefined}>
                    <Text>{job.title}</Text>
                    <Text>{stopping.has(job.id) ? "Stopping…" : (job.note ?? status)}</Text>
                  </Button>
                );
              }

              return (
                <Button
                  key={job.id}
                  // oxlint-disable-next-line jsx-a11y/aria-role -- a SwiftUI ButtonRole, not an ARIA role
                  role="destructive"
                  onPress={() => stop([job])}
                >
                  <Text>{job.title}</Text>
                  <Text>{status}</Text>
                  <Image systemName="stop.circle" />
                </Button>
              );
            })}
          </Section>
          {stoppable.length < 2 ? null : (
            <Button
              // oxlint-disable-next-line jsx-a11y/aria-role -- a SwiftUI ButtonRole, not an ARIA role
              role="destructive"
              label="Stop All"
              systemImage="stop.fill"
              onPress={() => stop(stoppable)}
            />
          )}
          {tasks.jobs.some((job) => job.terminal !== undefined) ? (
            <Button
              label="Show Terminals"
              systemImage="apple.terminal"
              onPress={() => {
                Keyboard.dismiss();
                router.push(terminalsHref({ kind: "chat", chat: tasks.chat }, folder));
              }}
            />
          ) : null}
        </>
      }
    />
  );
}
