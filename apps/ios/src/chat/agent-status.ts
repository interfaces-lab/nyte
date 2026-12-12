import { formatWholeDuration, runTaskState, toolStatus, toolTaskState } from "@nyte-ai/sdk/view";
import type { ChildTask, TaskCounts, TaskState, ToolMessage } from "@nyte-ai/sdk/view";
import type { ChatsRunView, IdChat } from "@nyte-ai/sdk/server";
import { runState } from "../ui/run-state.ts";
import type { RunState } from "../ui/run-state.ts";

const MINUTE = 60_000;

/** What a subagent is called before its chat names it. */
export const SUBAGENT_TITLE = "Subagent";

const AGENT_WORDS = {
  working: "Working",
  retrying: "Retrying",
  needsYou: "Needs you",
  failed: "Failed",
  finished: "Finished",
  neutral: "Stopped",
  stale: "Last seen working",
} as const satisfies Record<RunState, string>;

/** A subagent as a row draws it: its chat once there is one, its title, state and timing. */
export interface Agent {
  /** The call that started it, or its chat when no call is at hand. */
  readonly id: string;
  readonly child: IdChat | undefined;
  readonly title: string;
  readonly state: RunState;
  readonly startedAt: number | undefined;
  readonly endedAt: number | undefined;
}

/**
 * How a task shows on this device: a stop reads as stopped, not finished, and work last seen
 * going on a server that isn't live reads as stale.
 */
export function shownState(
  task: { readonly state: TaskState; readonly stopped?: boolean },
  frozen: boolean,
): RunState {
  const state = task.stopped === true ? "neutral" : runState(task.state);

  return frozen && running(state) ? "stale" : state;
}

/** A subagent from its chat's row. */
export function childAgent(task: ChildTask, frozen: boolean): Agent {
  return {
    id: task.id,
    child: task.id,
    title: task.title === "" ? SUBAGENT_TITLE : task.title,
    state: shownState(task, frozen),
    startedAt: task.startedAt,
    endedAt: task.endedAt,
  };
}

/** The subagent a delegate call started: its chat's row once read, else the call alone. */
export function callAgent(call: ToolMessage, tasks: readonly ChildTask[], frozen: boolean): Agent {
  const toolClass = call.state.class;
  const child = toolClass.kind === "delegate" ? (toolClass.child ?? undefined) : undefined;
  const task = tasks.find((candidate) => candidate.id === child);

  if (task !== undefined) return { ...childAgent(task, frozen), id: call.id };
  const status = toolStatus(call);

  return {
    id: call.id,
    child,
    title: (toolClass.kind === "delegate" ? toolClass.title : null) ?? SUBAGENT_TITLE,
    state: shownState({ state: toolTaskState(status), stopped: status.tone === "stopped" }, frozen),
    startedAt: undefined,
    endedAt: undefined,
  };
}

/** Where a chat's own run stands, as its subagent bar and the run sheet show it. */
export function runAgentState(run: ChatsRunView | undefined, frozen: boolean): RunState {
  return shownState({ state: runTaskState(run), stopped: run?.status === "stopped" }, frozen);
}

/** Whether the state is work still going on the server, as far as anyone knows. */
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

/** A subagent's or run's state and elapsed time, with its final duration once settled. */
export function agentStatus({
  state,
  startedAt,
  endedAt,
  now,
  minutes = false,
}: {
  state: RunState;
  startedAt: number | undefined;
  endedAt: number | undefined;
  now: number;
  /** Count whole minutes, and leave the clock out for the first, where seconds would flicker. */
  minutes?: boolean;
}): AgentStatus {
  const word = AGENT_WORDS[state];

  if (
    startedAt !== undefined &&
    endedAt !== undefined &&
    (state === "finished" || state === "failed")
  ) {
    return { word, rest: ` in ${formatWholeDuration(endedAt - startedAt)}` };
  }

  const elapsed = startedAt === undefined || !running(state) ? undefined : now - startedAt;
  const clock =
    elapsed === undefined || (minutes && elapsed < MINUTE)
      ? undefined
      : formatWholeDuration(minutes ? elapsed - (elapsed % MINUTE) : elapsed);

  return { word, rest: clock === undefined ? "" : ` · ${clock}` };
}

// WARNING: Hermes on iOS has no Intl.PluralRules, and constructing one at import crashes the app.
function form(count: number): "one" | "other" {
  return count === 1 ? "one" : "other";
}

const NEEDS_YOU = { one: "needs you", other: "need you" } as const;

/** The pill's words, the ones that need the person first: "1 needs you · 2 working". */
export function countWords(counts: TaskCounts): string[] {
  return [
    counts.waiting > 0 ? `${String(counts.waiting)} ${NEEDS_YOU[form(counts.waiting)]}` : undefined,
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
