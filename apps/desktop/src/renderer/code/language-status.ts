import type { LanguageProgress, LanguageStatus } from "@nyte-ai/sdk/server";

const STARTING_BACKOFF_MS = [150, 300, 500, 1000, 1500, 2000] as const;
const SETTLE_MS = [300, 600, 1000] as const;
const PROGRESS_POLL_MS = 400;
const MAX_POLLS = 150;
const REST_MS = 5000;
const UNTRUSTED_MS = 1000;

export interface ServerWork {
  readonly name: string;
  readonly progress: LanguageProgress;
}

export function activeWork(servers: readonly LanguageStatus[]): ServerWork | undefined {
  for (const server of servers) {
    const { progress } = server;

    if (progress !== undefined && progress.done !== true) return { name: server.name, progress };
  }

  return undefined;
}

export function workLabel(progress: LanguageProgress): string {
  const title = progress.title.replace(/(?:\.+|…)$/u, "").trim() || "Working";

  return progress.percentage === undefined
    ? `${title}…`
    : `${title} ${String(Math.round(progress.percentage))}%`;
}

export function workDetail(progress: LanguageProgress): string {
  const parts = [progress.title, progress.message].filter(
    (part): part is string => part !== undefined && part !== "",
  );
  const done = progress.percentage === undefined ? "" : ` (${String(progress.percentage)}%)`;

  return `${parts.join(": ")}${done}`;
}

export interface StatusPolling {
  readonly polls: number;
  readonly quiet: number;
}

/** Picks when the language servers' status is asked again, or undefined when no server serves the file. */
export function nextStatusPoll(
  servers: readonly LanguageStatus[],
  polling: StatusPolling,
): { readonly delay: number; readonly polling: StatusPolling } | undefined {
  if (servers.length === 0) return undefined;
  const rest = { delay: REST_MS, polling: { polls: 0, quiet: SETTLE_MS.length } };

  if (polling.polls >= MAX_POLLS) return rest;
  const polls = polling.polls + 1;

  if (servers.some((server) => server.state === "untrusted")) {
    return { delay: UNTRUSTED_MS, polling: { polls: 0, quiet: 0 } };
  }

  if (servers.some((server) => server.state === "starting")) {
    const delay = STARTING_BACKOFF_MS[Math.min(polling.polls, STARTING_BACKOFF_MS.length - 1)];

    return { delay: delay ?? STARTING_BACKOFF_MS[0], polling: { polls, quiet: 0 } };
  }
  if (activeWork(servers) !== undefined) {
    return { delay: PROGRESS_POLL_MS, polling: { polls, quiet: 0 } };
  }
  const delay = SETTLE_MS[polling.quiet];

  return delay === undefined || !servers.some((server) => server.state === "ready")
    ? rest
    : { delay, polling: { polls, quiet: polling.quiet + 1 } };
}
