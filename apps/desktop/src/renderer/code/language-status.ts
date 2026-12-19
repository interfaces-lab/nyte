import type { LanguageProgress, LanguageStatus } from "@nyte-ai/sdk/server";

const STARTING_BACKOFF_MS = [150, 300, 500, 1000, 1500, 2000] as const;
const SETTLE_MS = [300, 600, 1000] as const;
const PROGRESS_POLL_MS = 400;
const MAX_POLLS = 150;

/** What a server reports it is busy with, such as tsc loading a project, until it says the work is done. */
export interface ServerWork {
  /** The language server's name, as `language.status` reports it. */
  readonly name: string;
  /** What the server last reported about the work. */
  readonly progress: LanguageProgress;
}

/** The first unfinished work any of `servers` reports, or undefined when none is busy. */
export function activeWork(servers: readonly LanguageStatus[]): ServerWork | undefined {
  for (const server of servers) {
    const { progress } = server;

    if (progress !== undefined && progress.done !== true) return { name: server.name, progress };
  }

  return undefined;
}

/** The work in a few words for the status bar: "Loading…", or "Indexing 40%" once the server counts. */
export function workLabel(progress: LanguageProgress): string {
  const title = progress.title.replace(/(?:\.+|…)$/u, "").trim() || "Working";

  return progress.percentage === undefined
    ? `${title}…`
    : `${title} ${String(Math.round(progress.percentage))}%`;
}

/** The work in full, for the tooltip: its title, what the server says it is on, and how far along it is. */
export function workDetail(progress: LanguageProgress): string {
  const parts = [progress.title, progress.message].filter(
    (part): part is string => part !== undefined && part !== "",
  );
  const done = progress.percentage === undefined ? "" : ` (${String(progress.percentage)}%)`;

  return `${parts.join(": ")}${done}`;
}

/** How the status bar's polling of `language.status` stands, which decides when it stops asking. */
export interface StatusPolling {
  /** How many times the status bar has asked. */
  readonly polls: number;
  /** How many answers in a row had no server starting or busy. */
  readonly quiet: number;
}

/**
 * When to ask `language.status` again after an answer, or undefined to stop. It asks while a server starts and
 * while one reports work, then a few times more, since tsc starts loading a project only once it is shown a file
 * and reports nothing for a load under 250 ms.
 */
export function nextStatusPoll(
  servers: readonly LanguageStatus[],
  polling: StatusPolling,
): { readonly delay: number; readonly polling: StatusPolling } | undefined {
  if (polling.polls >= MAX_POLLS) return undefined;
  const polls = polling.polls + 1;

  if (servers.some((server) => server.state === "starting")) {
    const delay = STARTING_BACKOFF_MS[Math.min(polling.polls, STARTING_BACKOFF_MS.length - 1)];

    return { delay: delay ?? STARTING_BACKOFF_MS[0], polling: { polls, quiet: 0 } };
  }
  if (activeWork(servers) !== undefined) {
    return { delay: PROGRESS_POLL_MS, polling: { polls, quiet: 0 } };
  }
  const delay = SETTLE_MS[polling.quiet];

  return delay === undefined || !servers.some((server) => server.state === "ready")
    ? undefined
    : { delay, polling: { polls, quiet: polling.quiet + 1 } };
}
