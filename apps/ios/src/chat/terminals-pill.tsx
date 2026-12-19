import { Keyboard } from "react-native";
import { router, useIsFocused } from "expo-router";
import { Button, Image, Section, Text } from "@expo/ui/swift-ui";
import { disabled } from "@expo/ui/swift-ui/modifiers";
import { formatWholeDuration, taskEnded } from "@nyte-ai/sdk/view";
import type { JobTask } from "@nyte-ai/sdk/view";
import { describeError } from "../computers/connection.ts";
import { useConnection } from "../computers/host-context.tsx";
import { useClockValue } from "../ui/second-clock.ts";
import { GlassButton } from "../ui/glass-button.tsx";
import { toast } from "../ui/toast.tsx";
import { terminalsHref } from "../terminal/terminal-list.ts";
import { useChatStructure } from "./active-chat.tsx";
import { spelledStatus } from "./agent-status.ts";
import { useChatTasks } from "./chat-tasks.tsx";

const MINUTE = 60_000;

/**
 * The dock's pill while jobs the chat's agent started run in its terminals, as "2 terminals". Its
 * menu lists each by its command and how long it has run, in whole minutes, and choosing one stops
 * it. A job without a live terminal shows dimmed with its note, and can't be stopped from here.
 * Stop All, shown once two or more can stop, ends them all. Show Terminals opens the chat's
 * terminals. Hidden while none runs.
 */
export function TerminalsPill() {
  const connection = useConnection();
  const folder = useChatStructure().folder;
  const focused = useIsFocused();
  const tasks = useChatTasks();
  const jobs = tasks.jobs.filter((job) => !taskEnded(job.state));
  const stoppable = jobs.filter((job) => job.live);
  const now = useClockValue(focused && jobs.length > 0, (time) => time - (time % MINUTE));

  if (jobs.length === 0) return null;
  const count = `${String(jobs.length)} ${jobs.length === 1 ? "terminal" : "terminals"}`;
  const stop = (stopped: readonly JobTask[]) => {
    for (const job of stopped) {
      connection
        .call("activity.act", { id: job.id, action: "stop" })
        .catch((cause: unknown) => toast.error("Couldn't stop", describeError(cause)));
    }
  };

  return (
    <GlassButton
      label={count}
      accessibilityLabel={`Background terminals: ${count} running`}
      systemImage="apple.terminal"
      menu={
        <>
          <Section title="Running">
            {jobs.map((job) => {
              const elapsed = job.startedAt === undefined ? 0 : now - job.startedAt;
              const clock =
                elapsed < MINUTE ? "" : ` · ${formatWholeDuration(elapsed - (elapsed % MINUTE))}`;

              if (!job.live) {
                return (
                  <Button key={job.id} modifiers={[disabled(true)]} onPress={() => undefined}>
                    <Text>{job.title}</Text>
                    <Text>{job.note ?? spelledStatus({ word: "Running", rest: clock })}</Text>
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
                  <Text>{spelledStatus({ word: "Running", rest: clock })}</Text>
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
          <Button
            label="Show Terminals"
            systemImage="apple.terminal"
            onPress={() => {
              Keyboard.dismiss();
              router.push(terminalsHref({ kind: "chat", chat: tasks.chat }, folder));
            }}
          />
        </>
      }
    />
  );
}
