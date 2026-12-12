import type { CanvasState } from "@nyte-ai/plugin/canvas/schema";
import { isPart, thinking, tool } from "@nyte-ai/plugin/client";
import { asId } from "@nyte-ai/schema";
import type {
  Execution,
  JobId,
  Message,
  PartId,
  PartStatus,
  RunEnd,
  SessionId,
  ToolPartState,
  TurnId,
  UserContent,
} from "@nyte-ai/sdk";
import type { HeadView } from "@nyte-ai/sdk/client";
import { messageRow } from "./message-rows.ts";

/** One thing the agent did while it worked: a tool call or a stretch of thinking. */
export type Step =
  | {
      kind: "tool";
      id: string;
      part: PartId;
      state: ToolPartState;
      elided?: true;
      status: PartStatus;
      at: number;
    }
  | {
      kind: "thinking";
      id: string;
      text: string;
      streaming: boolean;
      at: number;
      took: number | undefined;
    };

export type ToolStep = Extract<Step, { kind: "tool" }>;

/** What the host says of one thing a chat runs beside itself, such as a subagent. */
export type BackgroundItem = HeadView["background"][number];

/**
 * A subagent this chat started, from the call that started it. A `create` call names no child, so
 * the host's background item started by that call does; `task` is the host's state for it.
 */
export interface AgentEntry {
  readonly id: string;
  readonly child: SessionId;
  readonly title: string | null;
  readonly task: BackgroundItem["state"] | undefined;
  readonly step: ToolStep;
}

export type LiveExecution = Exclude<Execution, { kind: "idle" }>;

/**
 * How a stretch of work stands: finished, the run's live tail, or the end of a run that stopped
 * or failed after its last text.
 */
export type WorkState =
  | { kind: "done" }
  | { kind: "live"; execution: LiveExecution; activity: string | null }
  | { kind: "ended"; end: RunEnd; unfinished: number };

/** A user message the person didn't write: a subagent's or a background job's report. */
export type Reporter = { kind: "subagent"; session: SessionId } | { kind: "job"; job: JobId };

export type UserDelivery =
  | { kind: "sent" }
  | { kind: "sending" }
  | { kind: "retrying"; reason: string }
  | { kind: "queued" }
  | { kind: "joining" };

type UserMessage = Extract<Message, { kind: "user" }>;

export type TranscriptRow =
  | { kind: "time"; id: string; at: number }
  | {
      kind: "user";
      id: string;
      message: UserMessage["id"];
      content: UserContent;
      delivery: UserDelivery;
    }
  | { kind: "parent"; id: string; text: string }
  | { kind: "relayed"; id: string; from: Reporter; text: string }
  | { kind: "answer"; id: string; text: string; streaming: boolean; activity?: string }
  | {
      kind: "work";
      id: string;
      steps: readonly Step[];
      endedAt: number | undefined;
      state: WorkState;
    }
  | { kind: "agents"; id: string; agents: readonly AgentEntry[] }
  | ({ kind: "canvas"; id: string; part: PartId } & CanvasState)
  | { kind: "summary"; id: string; text: string }
  | { kind: "marker"; id: string; text: string };

export type WorkRow = Extract<TranscriptRow, { kind: "work" }>;

export type AgentsRow = Extract<TranscriptRow, { kind: "agents" }>;

const TIMESTAMP_GAP = 15 * 60_000;

type Turn = HeadView["turns"][number];

function activityId(turn: TurnId, info: Turn | undefined) {
  return info?.run == null ? `turn:${turn}` : `run:${info.run}`;
}

function workRow(id: string, info: Turn | undefined, steps: Step[], execution: Execution): WorkRow {
  let state: WorkState = { kind: "done" };
  if (execution.kind !== "idle" && id === `run:${execution.run.id}`) {
    state = {
      kind: "live",
      execution,
      activity: info?.state.kind === "working" ? info.state.activity : null,
    };
  } else if (info?.state.kind === "ended" && info.state.end.kind !== "completed") {
    state = { kind: "ended", end: info.state.end, unfinished: info.summary.stopped };
  }
  return { kind: "work", id, steps, endedAt: info?.endedAt ?? undefined, state };
}

/** Activity is addressed by run even after its line has given way to the answer. */
export function activityFor(view: HeadView, id: string): WorkRow | undefined {
  const info = view.turns.find((candidate) => activityId(candidate.id, candidate) === id);
  const live = view.execution.kind !== "idle" && id === `run:${view.execution.run.id}`;
  if (!info && !live && !id.startsWith("turn:")) return undefined;
  const steps: Step[] = [];
  for (const message of view.messages) {
    if (info ? message.turn !== info.id : id !== `turn:${message.turn}`) continue;
    const step = messageStep(message);
    if (step) steps.push(step);
  }
  if (!live && !info && !steps.length) return undefined;
  return workRow(id, info, steps, view.execution);
}

/** Keep tool details off the transcript. Only ongoing work and outcomes without a normal reply need a line. */
export function transcriptRows(
  view: HeadView,
  { subagent = false }: { subagent?: boolean } = {},
): TranscriptRow[] {
  const turns = new Map(view.turns.map((turn) => [turn.id, turn]));
  const execution = view.execution;
  const liveRun = execution.kind === "idle" ? undefined : execution.run.id;
  const rows: TranscriptRow[] = [];
  const children = new Set<SessionId>();
  let turn: TurnId | undefined;
  let liveSteps: Step[] = [];
  let steps: Step[] = [];
  let answer = -1;
  let prompted: number | undefined;

  const stamp = (message: UserMessage) => {
    const previous = prompted;
    prompted = message.at;
    if (previous === undefined || message.at - previous >= TIMESTAMP_GAP) {
      rows.push({ kind: "time", id: `time:${message.id}`, at: message.at });
    }
  };

  const closeTurn = () => {
    if (turn === undefined) return;
    const info = turns.get(turn);
    if (liveRun !== undefined && info?.run === liveRun) {
      liveSteps = steps;
      return;
    }
    const id = activityId(turn, info);
    const reply = rows[answer];
    const ended = info?.state.kind === "ended";
    if (ended && info.state.end.kind !== "completed") {
      rows.push(workRow(id, info, steps, execution));
    } else if (reply?.kind === "answer") {
      if (steps.length) rows[answer] = withActivity(reply, id);
    } else if (steps.length || (ended && info.run !== null)) {
      rows.push(workRow(id, info, steps, execution));
    }
  };

  const lead = view.leadingPrompt;
  if (lead !== null) {
    stamp(lead);
    const row = messageRow(lead, subagent);
    if (row) rows.push(row);
    rows.push({ kind: "marker", id: `earlier:${lead.turn}`, text: "Earlier steps not shown" });
    turn = lead.turn;
  }

  for (const message of view.messages) {
    if (message.turn !== turn) {
      closeTurn();
      turn = message.turn;
      steps = [];
      answer = -1;
    }
    const step = messageStep(message);
    if (step !== undefined) {
      steps.push(step);
      const agent = agentEntry(step, view.background);
      if (agent !== undefined && !children.has(agent.child)) {
        children.add(agent.child);
        addAgent(rows, agent);
      }
      continue;
    }

    if (message.kind === "user") stamp(message);
    const row = messageRow(message, subagent);
    if (row === undefined) continue;
    if (row.kind === "answer" && /\S/u.test(row.text)) answer = rows.length;
    rows.push(row);
  }
  closeTurn();
  for (const message of view.queue) {
    const row = messageRow(message, subagent);
    if (row) rows.push(row);
  }

  if (execution.kind !== "idle") {
    const live = view.turns.find((candidate) => candidate.run === liveRun);
    rows.push(workRow(`run:${execution.run.id}`, live, liveSteps, execution));
  }
  return rows;
}

type Answer = Extract<TranscriptRow, { kind: "answer" }>;
const answers = new WeakMap<Answer, Answer>();
function withActivity(row: Answer, activity: string): Answer {
  const known = answers.get(row);
  if (known?.activity === activity) return known;
  const result = { ...row, activity };
  answers.set(row, result);
  return result;
}

const stepCache = new WeakMap<Message, Step>();
function messageStep(message: Message): Step | undefined {
  if (
    message.kind !== "part" ||
    (message.partKind !== tool.kind && message.partKind !== thinking.kind)
  ) {
    return undefined;
  }
  const known = stepCache.get(message);
  if (known !== undefined) return known;
  const step = toolStep(message) ?? thinkingStep(message);
  if (step !== undefined) stepCache.set(message, step);
  return step;
}

function toolStep(message: Message): Step | undefined {
  if (!isPart(message, tool)) return undefined;

  return {
    kind: "tool",
    id: message.id,
    part: message.part,
    state: message.state,
    elided: message.elided,
    status: message.status,
    at: message.at,
  };
}

function thinkingStep(message: Message): Step | undefined {
  if (!isPart(message, thinking)) return undefined;
  const settled = message.status.kind === "settled" ? message.status.endedAt : undefined;

  return {
    kind: "thinking",
    id: message.id,
    text: message.state.markdown,
    streaming: message.status.kind === "live",
    at: message.at,
    took: settled === undefined ? undefined : settled - message.at,
  };
}

function addAgent(rows: TranscriptRow[], agent: AgentEntry): void {
  const last = rows.at(-1);

  if (last?.kind === "agents") {
    rows[rows.length - 1] = { ...last, agents: [...last.agents, agent] };

    return;
  }

  rows.push({ kind: "agents", id: `agents:${agent.id}`, agents: [agent] });
}

function agentEntry(step: Step, background: readonly BackgroundItem[]): AgentEntry | undefined {
  if (step.kind !== "tool") return undefined;
  const delegate = step.state.class;

  if (delegate.kind !== "delegate") return undefined;

  if (delegate.role !== "task" && delegate.role !== "create") return undefined;
  const call = step.state.call;

  const task = background.find(
    (item) =>
      item.kind === "child" &&
      (delegate.child === null ? item.startedBy === call : item.id === delegate.child),
  );

  const child = delegate.child ?? (task === undefined ? undefined : asId<"session">(task.id));

  if (child === undefined) return undefined;

  return {
    id: step.id,
    child,
    title: delegate.title ?? task?.title ?? null,
    task: task?.state,
    step,
  };
}
