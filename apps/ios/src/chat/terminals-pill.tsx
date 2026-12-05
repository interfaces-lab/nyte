import { Button, Image, Section, Text } from "@expo/ui/swift-ui";
import type { JobView } from "@nyte-ai/sdk";
import { useHost } from "../computers/host-context.tsx";
import { useJobs } from "../computers/live.ts";
import { useSecondClock } from "../computers/second-clock.ts";
import { GlassButton } from "../ui/glass-button.tsx";
import { useActiveChat } from "./active-chat.tsx";
import { runningTerminals, terminalCount, terminalName, terminalStatus } from "./terminals.ts";

/** The chat's background terminals that still run, read from the host's jobs for its project. */
export function useRunningTerminals(): readonly JobView[] {
  const client = useHost().client;
  const active = useActiveChat();

  return runningTerminals(useJobs(client, active.row?.workspace), active.session);
}

/**
 * The dock's pill while the chat's terminals run in the background, as "2 terminals". Its menu
 * lists each by its command and how long it has run; choosing one stops it, and Stop All ends
 * every one. Hidden while none runs.
 */
export function TerminalsPill() {
  const actions = useActiveChat().actions;
  const terminals = useRunningTerminals();
  const now = useSecondClock(terminals.length > 0);

  if (terminals.length === 0) return null;
  const count = terminalCount(terminals.length);

  return (
    <GlassButton
      label={count}
      accessibilityLabel={`Background terminals: ${count} running`}
      systemImage="apple.terminal"
      menu={
        <>
          <Section title="Running">
            {terminals.map((job) => (
              <Button
                key={job.id}
                // oxlint-disable-next-line jsx-a11y/aria-role -- a SwiftUI ButtonRole, not an ARIA role
                role="destructive"
                onPress={() => actions.stopTerminals([job.id])}
              >
                <Text>{terminalName(job)}</Text>
                <Text>{terminalStatus(job, now)}</Text>
                <Image systemName="stop.circle" />
              </Button>
            ))}
          </Section>
          {terminals.length < 2 ? null : (
            <Button
              // oxlint-disable-next-line jsx-a11y/aria-role -- a SwiftUI ButtonRole, not an ARIA role
              role="destructive"
              label="Stop All"
              systemImage="stop.fill"
              onPress={() => actions.stopTerminals(terminals.map((job) => job.id))}
            />
          )}
        </>
      }
    />
  );
}
