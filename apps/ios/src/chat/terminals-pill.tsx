import { Button, Image, Section, Text } from "@expo/ui/swift-ui";
import { formatWholeDuration } from "@nyte-ai/plugin/client/presentation";
import type { JobView, SessionId } from "@nyte-ai/sdk";
import { useSecondClock } from "../computers/second-clock.ts";
import { GlassButton } from "../ui/glass-button.tsx";
import { useActiveChat } from "./active-chat.tsx";
import { spelledStatus } from "./agent-status.ts";

const MINUTE = 60_000;

/**
 * The chat's terminals still running in the background. A job the agent still waits on is the run
 * itself, which the composer's Stop ends, so it isn't one.
 */
export function runningTerminals(
  jobs: readonly JobView[] | undefined,
  session: SessionId,
): readonly JobView[] {
  return (jobs ?? []).filter(
    (job) => job.session === session && !job.foreground && job.state.kind === "running",
  );
}

/**
 * The dock's pill while the chat's terminals run in the background, as "2 terminals". Its menu
 * lists each by its command and how long it has run, in whole minutes; choosing one stops it, and
 * Stop All ends every one. Hidden while none runs.
 */
export function TerminalsPill({ terminals }: { terminals: readonly JobView[] }) {
  const actions = useActiveChat().actions;
  const now = useSecondClock(terminals.length > 0);

  if (terminals.length === 0) return null;
  const count = `${String(terminals.length)} ${terminals.length === 1 ? "terminal" : "terminals"}`;

  return (
    <GlassButton
      label={count}
      accessibilityLabel={`Background terminals: ${count} running`}
      systemImage="apple.terminal"
      menu={
        <>
          <Section title="Running">
            {terminals.map((job) => {
              const elapsed = now - job.startedAt;
              const clock =
                elapsed < MINUTE ? "" : ` · ${formatWholeDuration(elapsed - (elapsed % MINUTE))}`;

              return (
                <Button
                  key={job.id}
                  // oxlint-disable-next-line jsx-a11y/aria-role -- a SwiftUI ButtonRole, not an ARIA role
                  role="destructive"
                  onPress={() => actions.stopTerminals([job.id])}
                >
                  <Text>{job.command}</Text>
                  <Text>{spelledStatus({ word: "Running", rest: clock })}</Text>
                  <Image systemName="stop.circle" />
                </Button>
              );
            })}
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
