import {
  callWorkflow,
  formatWholeDuration,
  runTaskState,
  toolStatus,
  toolTaskState,
} from "@nyte-ai/sdk/view";
import type { ChildTask, SubagentTask, TaskCounts, TaskState, ToolPart } from "@nyte-ai/sdk/view";
import type { ChatsRunView, IdChat } from "@nyte-ai/sdk/server";
import { runState } from "../ui/run-state.ts";
import type { RunState } from "../ui/run-state.ts";

const MINUTE = 60_000;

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

export type AgentTask = ChildTask | SubagentTask;

export interface Agent {
  readonly id: string;
  readonly child: IdChat | undefined;
  readonly title: string;
  readonly state: RunState;
  readonly startedAt: number | undefined;
  readonly endedAt: number | undefined;
}

function shownState(
  task: { readonly state: TaskState; readonly stopped?: boolean },
  frozen: boolean,
): RunState {
  const state = task.stopped === true ? "neutral" : runState(task.state);

  return frozen && running(state) ? "stale" : state;
}

export function taskAgent(task: AgentTask, frozen: boolean): Agent {
  const child = task.kind === "child" ? task : undefined;

  return {
    id: task.id,
    child: child?.id,
    title: task.title === "" ? SUBAGENT_TITLE : task.title,
    state: shownState(task, frozen),
    startedAt: child?.startedAt,
    endedAt: child?.endedAt,
  };
}

export function callAgent(call: ToolPart, tasks: readonly AgentTask[], frozen: boolean): Agent {
  const toolClass = call.class;
  const child = toolClass.kind === "delegate" ? (toolClass.child ?? undefined) : undefined;
  const workflow = callWorkflow(call, tasks);
  const task =
    workflow === undefined || workflow === "ended"
      ? tasks.find((candidate) => candidate.id === child)
      : workflow;

  if (task !== undefined) return { ...taskAgent(task, frozen), id: call.id };
  const status = toolStatus(call);

  return {
    id: call.id,
    child,
    title: (toolClass.kind === "delegate" ? toolClass.title : null) ?? SUBAGENT_TITLE,
    state:
      workflow === "ended"
        ? "neutral"
        : shownState({ state: toolTaskState(status), stopped: status.tone === "stopped" }, frozen),
    startedAt: undefined,
    endedAt: workflow === "ended" ? undefined : call.endedAt,
  };
}

export function runAgentState(run: ChatsRunView | undefined, frozen: boolean): RunState {
  return shownState({ state: runTaskState(run), stopped: run?.status === "stopped" }, frozen);
}

export function running(state: RunState): boolean {
  return state === "working" || state === "retrying";
}

export function settled(state: RunState): boolean {
  return state === "finished" || state === "neutral";
}

export interface AgentStatus {
  readonly word: string;
  readonly rest: string;
}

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
  minutes?: boolean;
}): AgentStatus {
  const word = state === "neutral" && endedAt === undefined ? "Ended" : AGENT_WORDS[state];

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

export function countWords(counts: TaskCounts, frozen: boolean): string[] {
  const working = frozen ? counts.working + counts.retrying : counts.working;

  return [
    counts.waiting > 0 ? `${String(counts.waiting)} ${NEEDS_YOU[form(counts.waiting)]}` : undefined,
    working > 0 ? `${String(working)} ${frozen ? "last seen working" : "working"}` : undefined,
    !frozen && counts.retrying > 0 ? `${String(counts.retrying)} retrying` : undefined,
  ].filter((part) => part !== undefined);
}

const UNITS = {
  h: { one: "hour", other: "hours" },
  m: { one: "minute", other: "minutes" },
  s: { one: "second", other: "seconds" },
} as const;

export function spelledStatus(status: AgentStatus): string {
  return spellDurations(`${status.word}${status.rest}`);
}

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

export function finishedWords(count: number, alone: boolean): string {
  if (!alone) return `${String(count)} more finished`;

  return `${String(count)} ${AGENTS[form(count)]} finished`;
}
