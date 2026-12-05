import { formatWholeDuration, sessionMark, toolStatus } from "@nyte-ai/plugin/client/presentation";
import type { ToolTone } from "@nyte-ai/plugin/client/presentation";
import type { SessionInfo } from "@nyte-ai/sdk";
import { runState } from "../ui/run-state.ts";
import type { RunState } from "../ui/run-state.ts";
import type { AgentEntry, BackgroundItem } from "./transcript.ts";
import { liveRun } from "./view-helpers.ts";

const MINUTE = 60_000;

const AGENT_WORDS = {
  working: "Working",
  retrying: "Retrying",
  needsYou: "Needs you",
  failed: "Failed",
  finished: "Finished",
  neutral: "Stopped",
  stale: "Last seen working",
} as const satisfies Record<RunState, string>;

const TASK_STATES = {
  working: "working",
  waiting: "needsYou",
  failed: "failed",
  done: "finished",
} as const satisfies Record<BackgroundItem["state"], RunState>;

const TOOL_STATES = {
  running: "working",
  attention: "needsYou",
  failure: "failed",
  stopped: "neutral",
  success: "finished",
} as const satisfies Record<ToolTone, RunState>;

/**
 * Where a subagent stands. Its own session row decides; until that is read, the host's background
 * item, and before that the call that started it. `frozen` says the host isn't live, so running
 * work is only as last seen.
 */
export function agentState(
  child: SessionInfo | undefined,
  entry: Pick<AgentEntry, "task" | "step">,
  frozen: boolean,
): RunState {
  const state =
    child !== undefined
      ? runState(sessionMark(child))
      : entry.task !== undefined
        ? TASK_STATES[entry.task]
        : TOOL_STATES[toolStatus(entry.step).tone];

  return frozen && running(state) ? "stale" : state;
}

/** Whether the state is work still going on the host, as far as anyone knows. */
export function running(state: RunState): boolean {
  return state === "working" || state === "retrying";
}

/** Whether the subagent has nothing left to do or ask: it finished or was stopped. */
export function settled(state: RunState): boolean {
  return state === "finished" || state === "neutral";
}

/** A status line: the state's word, drawn in its colour, and what follows it. */
export interface AgentStatus {
  readonly word: string;
  /** Starts with its own separator, as " · 4m 12s" or " in 12m". */
  readonly rest: string;
}

/**
 * The line under a subagent's title: its state, how long it has run, then what it is doing, as
 * "Working · 4m 12s · Running tests". One that ended says how long it took: "Finished in 12m".
 */
export function agentStatus({
  child,
  state,
  now,
  doing,
  minutes = false,
}: {
  child: SessionInfo | undefined;
  state: RunState;
  now: number;
  doing?: string | undefined;
  /** Count whole minutes, and leave the clock out for the first, where seconds would flicker. */
  minutes?: boolean;
}): AgentStatus {
  const word = AGENT_WORDS[state];

  if (child !== undefined && (state === "finished" || state === "failed")) {
    return { word, rest: ` in ${formatWholeDuration(child.lastActivityAt - child.createdAt)}` };
  }

  const run = child === undefined || !running(state) ? undefined : liveRun(child);
  const elapsed = run === undefined ? undefined : now - run.startedAt;
  const clock =
    elapsed === undefined || (minutes && elapsed < MINUTE)
      ? undefined
      : formatWholeDuration(minutes ? elapsed - (elapsed % MINUTE) : elapsed);
  const after = [clock, doing].filter((part) => part !== undefined && part !== "");

  return { word, rest: after.map((part) => ` · ${part}`).join("") };
}

/** How many of a chat's running subagents need the person, work, or retry. */
export interface AgentCounts {
  readonly needsYou: number;
  readonly working: number;
  readonly retrying: number;
}

/** The counts the dock's pill shows, from the subagents' own rows. Ended ones don't count. */
export function agentCounts(children: readonly SessionInfo[]): AgentCounts {
  const states = children.map((child) => runState(sessionMark(child)));

  return {
    needsYou: states.filter((state) => state === "needsYou").length,
    working: states.filter((state) => state === "working").length,
    retrying: states.filter((state) => state === "retrying").length,
  };
}

// WARNING: Hermes on iOS has no Intl.PluralRules, and constructing one at import crashes the app.
function form(count: number): "one" | "other" {
  return count === 1 ? "one" : "other";
}

const NEEDS_YOU = { one: "needs you", other: "need you" } as const;

/** The pill's words, the ones that need the person first: "1 needs you · 2 working". */
export function countWords(counts: AgentCounts): string[] {
  const needs = NEEDS_YOU[form(counts.needsYou)];

  return [
    counts.needsYou > 0 ? `${String(counts.needsYou)} ${needs}` : undefined,
    counts.working > 0 ? `${String(counts.working)} working` : undefined,
    counts.retrying > 0 ? `${String(counts.retrying)} retrying` : undefined,
  ].filter((part) => part !== undefined);
}

const UNITS = {
  h: { one: "hour", other: "hours" },
  m: { one: "minute", other: "minutes" },
  s: { one: "second", other: "seconds" },
} as const;

/** A status line with its durations spelled out, as "Working · 4 minutes 12 seconds". */
export function spelledStatus(status: AgentStatus): string {
  return spellDurations(`${status.word}${status.rest}`);
}

/**
 * A status line as VoiceOver should say it: separators become pauses and "4m 12s" becomes
 * "4 minutes 12 seconds", which it would otherwise read as metres.
 */
export function spokenStatus(status: AgentStatus): string {
  return spellDurations(`${status.word}${status.rest.replaceAll(" · ", ", ")}`);
}

function spellDurations(text: string): string {
  return text.replaceAll(
    /\b(\d+)([hms])\b/gu,
    (_match, count: string, unit: keyof typeof UNITS) =>
      `${count} ${UNITS[unit][form(Number(count))]}`,
  );
}

const AGENTS = { one: "agent", other: "agents" } as const;

/** The folded line for a group's finished subagents: "3 agents finished", or "2 more finished". */
export function finishedWords(count: number, alone: boolean): string {
  if (!alone) return `${String(count)} more finished`;

  return `${String(count)} ${AGENTS[form(count)]} finished`;
}
