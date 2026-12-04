import { canvas } from "@nyte-ai/plugin/canvas/schema";
import type { CanvasState } from "@nyte-ai/plugin/canvas/schema";
import { branchSummary, compaction, isPart, text, thinking, tool } from "@nyte-ai/plugin/client";
import type {
  Execution,
  Message,
  PartId,
  PartStatus,
  SessionId,
  ToolClass,
  ToolPartState,
  TurnId,
  UserContent,
} from "@nyte-ai/sdk";
import type { HeadView } from "@nyte-ai/sdk/client";
import { failureNotice, formatWholeDuration } from "@nyte-ai/plugin/client/presentation";
import type { TaskState } from "@nyte-ai/plugin/client/presentation";

export type ActivityPart =
  | {
      kind: "tool";
      id: string;
      part: PartId;
      state: ToolPartState;
      elided?: true;
      status: PartStatus;
    }
  | { kind: "thinking"; id: string; text: string; streaming: boolean };

export type ToolActivity = Extract<ActivityPart, { kind: "tool" }>;

type UserMessage = Extract<Message, { kind: "user" }>;

type Turn = HeadView["turns"][number];

export type WorkSummary = Turn["summary"];

export type RunPhase =
  | { kind: "live"; execution: Exclude<Execution, { kind: "idle" }> }
  | {
      kind: "ended";
      end: Extract<Turn["state"], { kind: "ended" }>["end"];
      elapsed: number;
      summary: WorkSummary;
    }
  | { kind: "settled" };

/** Who put a message into this chat when the person didn't: the agent that delegated it, one of its subagents reporting back, or a background job reporting back. */
export type Sender =
  | { kind: "parent" }
  | { kind: "subagent"; session: SessionId }
  | { kind: "job" };

export type UserDelivery =
  | { kind: "sent" }
  | { kind: "sending" }
  | { kind: "retrying"; reason: string }
  | { kind: "queued" }
  | { kind: "joining" };

export type ChatRow =
  | {
      kind: "user";
      id: string;
      message: UserMessage["id"];
      content: UserContent;
      delivery: UserDelivery;
    }
  | { kind: "relayed"; id: string; from: Sender; text: string }
  | { kind: "time"; id: string; at: number }
  | { kind: "assistant"; id: string; text: string; streaming: boolean }
  | {
      kind: "canvas";
      id: string;
      part: PartId;
      title: string;
      runtime: number;
      code: string;
      height: number | null;
      heights?: CanvasState["heights"];
      error: string | null;
    }
  | {
      kind: "subagent";
      id: string;
      child: SessionId;
      delegate: Extract<ToolClass, { kind: "delegate" }>;
      tool: ToolActivity;
    }
  | { kind: "activity"; id: string; parts: readonly ActivityPart[]; run: RunPhase }
  | { kind: "summary"; id: string; text: string }
  | { kind: "marker"; id: string; text: string };

const TIMESTAMP_GAP = 15 * 60_000;

const rowsOf = new WeakMap<Message, ChatRow>();

const relayedRowsOf = new WeakMap<Message, ChatRow>();

function userDelivery(status: UserMessage["status"]): UserDelivery {
  switch (status.kind) {
    case "landed":
      return { kind: "sent" };
    case "unsent":
      return status.retrying === null
        ? { kind: "sending" }
        : { kind: "retrying", reason: status.retrying.reason };
    case "pending":
      switch (status.schedule.kind) {
        case "joined":
        case "attached":
          return { kind: "joining" };
        case "next-turn":
          return { kind: "queued" };
        case "deciding":
          return { kind: "sending" };
        default: {
          const exhaustive: never = status.schedule;

          return exhaustive;
        }
      }
    default: {
      const exhaustive: never = status;

      return exhaustive;
    }
  }
}

function sender(message: UserMessage, subagent: boolean): Sender | undefined {
  switch (message.source.kind) {
    case "child":
      return { kind: "subagent", session: message.source.session };
    case "job":
      return { kind: "job" };
    case "user":
      return subagent ? { kind: "parent" } : undefined;
    default:
      return undefined;
  }
}

function contentText(content: UserContent): string {
  if (typeof content === "string") return content;

  return content
    .flatMap((part) => {
      switch (part.kind) {
        case "text":
        case "excerpt":
          return [part.text];
        case "skill":
          return [`/${part.name}`];
        case "reference":
          return [`@${part.path}`];
        case "file":
          return [];
        default: {
          const exhaustive: never = part;

          return exhaustive;
        }
      }
    })
    .join("\n\n");
}

function messageRow(message: Message, subagent: boolean): ChatRow | undefined {
  const from = message.kind === "user" ? sender(message, subagent) : undefined;
  const rows = from === undefined ? rowsOf : relayedRowsOf;
  const cached = rows.get(message);

  if (cached !== undefined) return cached;

  const row: ChatRow | undefined =
    message.kind === "user" && from !== undefined
      ? {
          kind: "relayed",
          id: `submission:${message.id}`,
          from,
          text: contentText(message.content),
        }
      : message.kind === "user"
        ? {
            kind: "user",
            id: `submission:${message.id}`,
            message: message.id,
            content: message.content,
            delivery: userDelivery(message.status),
          }
        : isPart(message, text)
          ? {
              kind: "assistant",
              id: message.id,
              text: message.state.markdown,
              streaming: message.status.kind === "live",
            }
          : isPart(message, canvas)
            ? { kind: "canvas", id: message.id, part: message.part, ...message.state }
            : isPart(message, branchSummary)
              ? { kind: "summary", id: message.id, text: message.state.markdown }
              : isPart(message, compaction)
                ? { kind: "marker", id: message.id, text: "Earlier context summarized" }
                : undefined;

  if (row !== undefined) rows.set(message, row);

  return row;
}

function activityPart(message: Message): ActivityPart | undefined {
  if (isPart(message, tool)) {
    return {
      kind: "tool",
      id: message.id,
      part: message.part,
      state: message.state,
      elided: message.elided,
      status: message.status,
    };
  }

  if (isPart(message, thinking)) {
    return {
      kind: "thinking",
      id: message.id,
      text: message.state.markdown,
      streaming: message.status.kind === "live",
    };
  }

  return undefined;
}

function subagentRow(step: ActivityPart): Extract<ChatRow, { kind: "subagent" }> | undefined {
  if (step.kind !== "tool") return undefined;
  const delegate = step.state.class;

  if (delegate.kind !== "delegate" || delegate.child === null) return undefined;

  if (delegate.role !== "task" && delegate.role !== "create") return undefined;

  return {
    kind: "subagent",
    id: `subagent:${step.id}`,
    child: delegate.child,
    delegate,
    tool: step,
  };
}

function settledRun(info: Turn | undefined, parts: readonly ActivityPart[]): RunPhase | undefined {
  if (info?.state.kind === "ended" && (info.run !== null || parts.length > 0)) {
    return {
      kind: "ended",
      end: info.state.end,
      elapsed: (info.endedAt ?? info.startedAt) - info.startedAt,
      summary: info.summary,
    };
  }

  return parts.length === 0 ? undefined : { kind: "settled" };
}

/** `subagent` is a chat an agent delegated, where only its parent agent writes. */
export function conversationRows(
  view: HeadView,
  { subagent = false }: { subagent?: boolean } = {},
): ChatRow[] {
  const turns = new Map(view.turns.map((turn) => [turn.id, turn]));
  const execution = view.execution;
  const liveRun = execution.kind === "idle" ? undefined : execution.run.id;
  const rows: ChatRow[] = [];
  const children = new Set<SessionId>();
  let parts: ActivityPart[] = [];
  let turn: TurnId | undefined;
  let live: { id: string; parts: readonly ActivityPart[] } | undefined;
  let prompted: number | undefined;

  const stamp = (message: UserMessage) => {
    const previous = prompted;
    prompted = message.at;

    if (previous !== undefined && message.at - previous < TIMESTAMP_GAP) return;
    rows.push({ kind: "time", id: `time:${message.id}`, at: message.at });
  };

  const closeTurn = () => {
    if (turn === undefined) return;
    const info = turns.get(turn);
    const id = `run:${turn}`;

    if (liveRun !== undefined && info?.run === liveRun) {
      live = { id, parts };

      return;
    }

    const run = settledRun(info, parts);

    if (run !== undefined) rows.push({ kind: "activity", id, parts, run });
  };

  const lead = view.leadingPrompt;

  if (lead !== null) {
    const leadRow = messageRow(lead, subagent);
    stamp(lead);

    if (leadRow !== undefined) rows.push(leadRow);
    rows.push({ kind: "marker", id: `earlier:${lead.turn}`, text: "Earlier steps not shown" });
    turn = lead.turn;
  }

  for (const message of view.messages) {
    if (message.turn !== turn) {
      closeTurn();
      turn = message.turn;
      parts = [];
    }

    const step = activityPart(message);

    if (step !== undefined) {
      parts.push(step);
      const card = subagentRow(step);

      if (card !== undefined && !children.has(card.child)) {
        children.add(card.child);
        rows.push(card);
      }

      continue;
    }

    if (message.kind === "user") stamp(message);
    const row = messageRow(message, subagent);

    if (row !== undefined) rows.push(row);
  }

  closeTurn();
  rows.push(...view.queue.flatMap((message) => messageRow(message, subagent) ?? []));

  if (execution.kind !== "idle") {
    rows.push({
      kind: "activity",
      id: live?.id ?? `run:${execution.run.id}`,
      parts: live?.parts ?? [],
      run: { kind: "live", execution },
    });
  }

  return rows;
}

export type RunTone = "working" | "retrying" | "needsYou" | "done" | "stopped" | "failed";

export interface RunLine {
  tone: RunTone;
  lead: string;
  detail: string | undefined;
  note: string | undefined;
}

export function runLine(
  run: RunPhase,
  { mark, asking, activity }: { mark: TaskState; asking: boolean; activity: string | undefined },
): RunLine {
  if (run.kind === "settled") return line("done", activity ?? "Activity");

  if (run.kind === "ended") return endedLine(run);
  const execution = run.execution;

  if (execution.kind === "live") {
    return line("working", "Working", execution.stopping ? "Stopping…" : activity);
  }

  if (execution.kind === "retrying") return line("retrying", "Retrying", execution.reason);

  if (execution.on.kind === "part" || mark === "waiting") {
    return line("needsYou", asking ? "Needs an answer" : "Needs approval");
  }

  return line(
    "working",
    "Working",
    execution.on.kind === "run" ? "Waiting for a subagent" : "Waiting for background work",
  );
}

function endedLine(run: Extract<RunPhase, { kind: "ended" }>): RunLine {
  const unfinished = run.summary.stopped;

  const stopped = line(
    "stopped",
    "Stopped",
    unfinished === 0 ? undefined : `${count(unfinished, "tool")} didn't finish`,
  );

  switch (run.end.kind) {
    case "completed":
      return line("done", `Worked ${formatWholeDuration(run.elapsed)}`, workSummary(run.summary));
    case "stopped":
      return stopped;
    case "failed": {
      if (run.end.failure.class === "aborted") return stopped;
      const notice = failureNotice(run.end.failure);

      return line(
        "failed",
        "Failed",
        notice.text,
        notice.recovery === undefined ? "Reply to retry" : undefined,
      );
    }
    default: {
      const exhaustive: never = run.end;

      return exhaustive;
    }
  }
}

function line(tone: RunTone, lead: string, detail?: string, note?: string): RunLine {
  return { tone, lead, detail, note };
}

function workSummary(summary: WorkSummary): string | undefined {
  const work = summary.byClass;
  const files = new Set([...work.read.paths, ...work.edit.paths]).size;

  const parts = [
    files === 0 ? undefined : count(files, "file"),
    work.shell.count === 0 ? undefined : count(work.shell.count, "command"),
    work.delegate.count === 0 ? undefined : count(work.delegate.count, "agent action"),
    work.custom.count === 0 ? undefined : count(work.custom.count, "other action"),
  ].filter((part) => part !== undefined);

  return parts.length === 0 ? undefined : parts.join(", ");
}

function count(n: number, noun: string): string {
  return `${String(n)} ${noun}${n === 1 ? "" : "s"}`;
}
