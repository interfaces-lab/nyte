import type { JobView, SessionId } from "@nyte-ai/sdk";

const MINUTE = 60_000;

const HOUR = 60 * MINUTE;

/**
 * The chat's terminals still running in the background, oldest first. A job the agent still waits
 * on is the run itself, which the composer's Stop ends, so it isn't one.
 */
export function runningTerminals(
  jobs: readonly JobView[] | undefined,
  session: SessionId,
): readonly JobView[] {
  return (jobs ?? [])
    .filter((job) => job.session === session && !job.foreground && job.state.kind === "running")
    .toSorted((left, right) => left.startedAt - right.startedAt);
}

// WARNING: Hermes on iOS has no Intl.PluralRules, and constructing one at import crashes the app.
function form(count: number): "one" | "other" {
  return count === 1 ? "one" : "other";
}

const TERMINALS = { one: "terminal", other: "terminals" } as const;

const HOURS = { one: "hour", other: "hours" } as const;

const MINUTES = { one: "minute", other: "minutes" } as const;

/** The pill's words: "1 terminal", "3 terminals". */
export function terminalCount(count: number): string {
  return `${String(count)} ${TERMINALS[form(count)]}`;
}

/** What a terminal runs, or its title when it was started without a command. */
export function terminalName(job: JobView): string {
  return job.command.trim() === "" ? job.title : job.command;
}

/**
 * How long a terminal has run, in whole minutes spelled out so a menu neither flickers nor reads
 * "4m" as metres: "Running · 1 hour 4 minutes". Under a minute it says "Running".
 */
export function terminalStatus(job: JobView, now: number): string {
  const elapsed = now - job.startedAt;

  if (elapsed < MINUTE) return "Running";
  const hours = Math.floor(elapsed / HOUR);
  const minutes = Math.floor((elapsed % HOUR) / MINUTE);

  const parts = [
    hours > 0 ? `${String(hours)} ${HOURS[form(hours)]}` : undefined,
    minutes > 0 ? `${String(minutes)} ${MINUTES[form(minutes)]}` : undefined,
  ].filter((part) => part !== undefined);

  return `Running · ${parts.join(" ")}`;
}
