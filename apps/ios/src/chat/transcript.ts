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
  | { kind: "answer"; id: string; text: string; streaming: boolean }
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

/**
 * The rows a head's view draws, in order. Each stretch of work becomes one `work` row placed
 * before the text it produced; a live run's last stretch is the final row. In a `subagent` chat
 * the person's messages are its parent agent's.
 */
export function transcriptRows(
  view: HeadView,
  { subagent = false }: { subagent?: boolean } = {},
): TranscriptRow[] {
  const turns = new Map(view.turns.map((turn) => [turn.id, turn]));
  const execution = view.execution;
  const liveRun = execution.kind === "idle" ? undefined : execution.run.id;
  const rows: TranscriptRow[] = [];
  const children = new Set<SessionId>();
  let steps: Step[] = [];
  let turn: TurnId | undefined;
  let liveSteps: readonly Step[] = [];
  let prompted: number | undefined;

  const stamp = (message: UserMessage) => {
    const previous = prompted;
    prompted = message.at;

    if (previous !== undefined && message.at - previous < TIMESTAMP_GAP) return;
    rows.push({ kind: "time", id: `time:${message.id}`, at: message.at });
  };

  const closeWork = (endedAt: number | undefined, state: WorkState = { kind: "done" }) => {
    if (steps.length > 0) rows.push(workRow(steps, endedAt, state));
    steps = [];
  };

  const closeTurn = () => {
    const info = turn === undefined ? undefined : turns.get(turn);

    if (liveRun !== undefined && info?.run === liveRun) {
      liveSteps = steps;
      steps = [];

      return;
    }

    if (info?.state.kind !== "ended" || info.state.end.kind === "completed") {
      closeWork(info?.endedAt ?? undefined);

      return;
    }

    const ending = {
      kind: "ended",
      end: info.state.end,
      unfinished: info.summary.stopped,
    } as const;

    rows.push(
      steps.length > 0
        ? workRow(steps, info.endedAt ?? undefined, ending)
        : { ...workRow([], undefined, ending), id: `end:${info.id}` },
    );
    steps = [];
  };

  const lead = view.leadingPrompt;

  if (lead !== null) {
    stamp(lead);
    pushRow(rows, messageRow(lead, subagent));
    rows.push({ kind: "marker", id: `earlier:${lead.turn}`, text: "Earlier steps not shown" });
    turn = lead.turn;
  }

  for (const message of view.messages) {
    if (message.turn !== turn) {
      closeTurn();
      turn = message.turn;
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

    if (row !== undefined) closeWork(message.at);
    pushRow(rows, row);
  }

  closeTurn();
  rows.push(...view.queue.flatMap((message) => messageRow(message, subagent) ?? []));

  if (execution.kind === "idle") return rows;

  const live = view.turns.find((candidate) => candidate.run === liveRun);
  const activity = live?.state.kind === "working" ? live.state.activity : null;
  const tail = workRow(liveSteps, undefined, { kind: "live", execution, activity });

  rows.push(liveSteps.length > 0 ? tail : { ...tail, id: `run:${execution.run.id}` });

  return rows;
}

function workRow(steps: readonly Step[], endedAt: number | undefined, state: WorkState): WorkRow {
  return { kind: "work", id: `work:${steps[0]?.id ?? ""}`, steps, endedAt, state };
}

function pushRow(rows: TranscriptRow[], row: TranscriptRow | undefined): void {
  if (row !== undefined) rows.push(row);
}

function messageStep(message: Message): Step | undefined {
  return toolStep(message) ?? thinkingStep(message);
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
