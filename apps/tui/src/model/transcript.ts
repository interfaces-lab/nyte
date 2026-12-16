import type { ChatsLive, ChatsRetry, ChatsStep, ChatsTurn, IdEntry } from "@nyte-ai/sdk/server";
import {
  failureNotice,
  partKey,
  runFailure,
  runSpan,
  transcriptTurns,
  waitingLabel,
} from "@nyte-ai/sdk/view";
import type { Message, TurnSteps, TurnView } from "@nyte-ai/sdk/view";
import { codeMentions, shownMentions } from "../lib/mentions.ts";
import type { Span } from "../lib/mentions.ts";
import { toolCard } from "../lib/tool-card.ts";
import type { ToolCardModel } from "../lib/tool-card.ts";
import { liveRun } from "./chat.ts";
import type { ChatView, TurnWork } from "./chat.ts";

export type Block =
  | {
      readonly kind: "user";
      readonly key: string;
      readonly text: string;
      readonly mentions: readonly Span[];
      readonly pending: boolean;
      readonly cut: boolean;
    }
  | {
      readonly kind: "thinking";
      readonly key: string;
      readonly text: string;
      readonly live: boolean;
    }
  | {
      readonly kind: "text";
      readonly key: string;
      readonly text: string;
      readonly live: boolean;
      readonly cut: boolean;
    }
  | { readonly kind: "tool"; readonly key: string; readonly card: ToolCardModel }
  | { readonly kind: "note"; readonly key: string; readonly text: string };

export type TurnStatus =
  | { readonly kind: "working"; readonly activity: string | null; readonly startedAt: number }
  | { readonly kind: "retrying"; readonly retry: ChatsRetry; readonly startedAt: number }
  | { readonly kind: "thinking"; readonly startedAt: number }
  | { readonly kind: "waiting"; readonly label: string }
  | {
      readonly kind: "settled";
      readonly durationMs: number | null;
      readonly failure: string | null;
      readonly stopped: boolean;
    };

export interface TurnModel {
  readonly key: string;
  readonly blocks: readonly Block[];
  readonly status: TurnStatus | null;
}

export interface TranscriptModel {
  readonly turns: readonly TurnModel[];
  readonly earlier: boolean;
}

export interface TranscriptInput {
  readonly view: ChatView | null;
  readonly asking: boolean;
  readonly unsent: readonly { readonly id: string; readonly text: string }[];
  readonly expanded: boolean;
  readonly whole: ReadonlyMap<string, string>;
  readonly cwd: string;
  /** The message being rewritten: the transcript stops before it. */
  readonly editing: string | null;
}

const NO_CHATS: ReadonlySet<string> = new Set();

const MIN_REPORTED_DURATION_MS = 60_000;

const NO_STEPS: ReadonlyMap<string, ChatsStep> = new Map();

const stepBlocks = new WeakMap<
  ChatsStep,
  {
    readonly turn: string;
    readonly expanded: boolean;
    readonly cwd: string;
    readonly progress: string | undefined;
    readonly whole: string | undefined;
    readonly status: Message["status"]["kind"];
    readonly block: Block | null;
  }
>();

let lastTranscript: { readonly input: TranscriptInput; readonly model: TranscriptModel } | null =
  null;

export function deriveTranscript(input: TranscriptInput): TranscriptModel {
  if (
    lastTranscript !== null &&
    lastTranscript.input.view === input.view &&
    lastTranscript.input.asking === input.asking &&
    lastTranscript.input.expanded === input.expanded &&
    lastTranscript.input.whole === input.whole &&
    lastTranscript.input.cwd === input.cwd &&
    lastTranscript.input.editing === input.editing &&
    lastTranscript.input.unsent.length === input.unsent.length &&
    lastTranscript.input.unsent.every((item, index) => item === input.unsent[index])
  ) {
    return lastTranscript.model;
  }

  const { view } = input;
  const turns: TurnModel[] = [];

  if (view !== null) {
    const cut =
      input.editing === null ? -1 : view.turns.findIndex((turn) => turn.id === input.editing);
    const visible = cut === -1 ? view.turns : view.turns.slice(0, cut);
    const latest = visible.at(-1);
    const active = liveRun(view);
    const latestRunId =
      latest === undefined
        ? undefined
        : (active?.id ?? view.runs.get(latest.run)?.id ?? latest.run);
    const latestWork = latest === undefined ? undefined : view.work.get(latest.id);
    const workLive = latestWork?.live ?? undefined;
    const viewLive = view.live ?? undefined;
    const live =
      latest === undefined
        ? undefined
        : workLive?.run === latestRunId
          ? workLive
          : viewLive?.run === latestRunId
            ? viewLive
            : undefined;
    const work = new Map<IdEntry, TurnSteps>();

    for (const turn of visible) {
      work.set(turn.id, { status: "ready", data: { steps: view.work.get(turn.id)?.steps ?? [] } });
    }

    const views = transcriptTurns({
      turns: visible,
      runs: [...view.runs.values()],
      work,
      live,
    });

    for (const turnView of views) {
      const turnWork = view.work.get(turnView.turn.id) ?? null;

      turns.push({
        key: turnView.turn.id,
        blocks: turnBlocks(turnView, turnWork, input),
        status: turnView.lastOfRun
          ? turnStatus(
              turnView,
              turnView.latest && input.asking,
              turnView.latest ? live : undefined,
            )
          : null,
      });
    }
  }

  if (input.unsent.length > 0) {
    turns.push({
      key: "unsent",
      blocks: input.unsent.map((message) => ({
        kind: "user",
        key: message.id,
        ...shownMentions(message.text, input.cwd),
        pending: true,
        cut: false,
      })),
      status: null,
    });
  }

  const model: TranscriptModel = { turns, earlier: view !== null && view.earlier !== null };

  lastTranscript = { input, model };

  return model;
}

function turnBlocks(
  turnView: TurnView,
  work: TurnWork | null,
  input: TranscriptInput,
): readonly Block[] {
  const { turn } = turnView;
  const blocks: Block[] = [];

  if (turn.text !== undefined || turn.files !== undefined) {
    blocks.push({
      kind: "user",
      key: turn.id,
      ...shownMentions(turn.text ?? "", input.cwd),
      pending: false,
      cut: turn.clipped !== undefined,
    });
  }

  if (work !== null && work.earlier !== null) {
    blocks.push({
      kind: "note",
      key: `${turn.id}:earlier`,
      text: "earlier steps not shown",
    });
  }

  const stepsByKey =
    work === null || work.steps.length === 0
      ? NO_STEPS
      : new Map(work.steps.map((step) => [step.key, step]));

  for (const message of turnView.messages) {
    const step = stepsByKey.get(message.id);
    const block =
      step !== undefined
        ? cachedStepBlock(turn, step, message, input)
        : buildMessageBlock(turn, message, undefined, input);

    if (block !== null) blocks.push(block);
  }

  const answer = turn.answer;

  if (answer !== undefined && answer.text !== "") {
    blocks.push({
      kind: "text",
      key: answer.id,
      text: codeMentions(answer.text, input.cwd),
      live: false,
      cut: answer.clipped !== undefined,
    });
  }

  return blocks;
}

function cachedStepBlock(
  turn: ChatsTurn,
  step: ChatsStep,
  message: Message,
  input: TranscriptInput,
): Block | null {
  const progress =
    message.partKind === "tool" && message.state.phase === "running"
      ? message.state.progress?.text
      : undefined;
  const whole =
    message.partKind === "tool" && message.result !== undefined
      ? input.whole.get(message.result)
      : undefined;
  const held = stepBlocks.get(step);

  if (
    held !== undefined &&
    held.turn === turn.id &&
    held.expanded === input.expanded &&
    held.cwd === input.cwd &&
    held.progress === progress &&
    held.whole === whole &&
    held.status === message.status.kind
  ) {
    return held.block;
  }

  const block = buildMessageBlock(turn, message, step, input);

  stepBlocks.set(step, {
    turn: turn.id,
    expanded: input.expanded,
    cwd: input.cwd,
    progress,
    whole,
    status: message.status.kind,
    block,
  });

  return block;
}

function buildMessageBlock(
  turn: ChatsTurn,
  message: Message,
  step: ChatsStep | undefined,
  input: TranscriptInput,
): Block | null {
  switch (message.partKind) {
    case "thinking": {
      if (message.state.markdown === "") return null;

      return {
        kind: "thinking",
        key: `${turn.id}:${partKey(message)}`,
        text: message.state.markdown,
        live: message.status.kind === "live",
      };
    }
    case "text": {
      if (message.state.markdown === "") return null;

      return {
        kind: "text",
        key: `${turn.id}:${partKey(message)}`,
        text: codeMentions(message.state.markdown, input.cwd),
        live: message.status.kind === "live",
        cut: step?.clipped !== undefined,
      };
    }
    case "compaction":
      return {
        kind: "note",
        key: `${turn.id}:${message.id}`,
        text: "The chat was compacted here.",
      };
    case "tool": {
      const whole = message.result === undefined ? undefined : input.whole.get(message.result);

      return {
        kind: "tool",
        key: `${turn.id}:${message.id}`,
        card: toolCard(message, {
          expanded: input.expanded,
          cwd: input.cwd,
          whole,
          clipped: step?.clipped ?? null,
        }),
      };
    }
    case "canvas":
      return null;
    default: {
      const _exhaustive: never = message;

      return _exhaustive;
    }
  }
}

function turnStatus(
  turnView: TurnView,
  asking: boolean,
  live: ChatsLive | undefined,
): TurnStatus | null {
  const { run, state } = turnView;

  if (run === undefined || run.partial === true) return null;
  const { startedAt, endedAt } = runSpan(run);

  if (state === "running") {
    if (asking || run.waiting?.on === "owner") {
      return {
        kind: "waiting",
        label: waitingLabel({ on: "owner" }, NO_CHATS) ?? "Waiting for your answer",
      };
    }

    if (run.status === "stopping") return { kind: "working", activity: "Stopping", startedAt };
    if (run.status === "unresponsive") {
      return { kind: "working", activity: "Not responding; stop again to force it", startedAt };
    }
    if (turnView.retry !== undefined) {
      return { kind: "retrying", retry: { ...turnView.retry }, startedAt };
    }
    if (live?.items.some((item) => item.kind === "retry") === true) {
      return { kind: "working", activity: "Retrying…", startedAt };
    }
    const lastLive = turnView.messages.at(-1);

    if (lastLive?.partKind === "thinking" && lastLive.status.kind === "live") {
      return { kind: "thinking", startedAt };
    }

    return {
      kind: "working",
      activity:
        run.status === "queued" ? "Waiting for the engine" : (turnView.live.waiting ?? null),
      startedAt,
    };
  }

  const duration = turnView.workedMs ?? (endedAt === undefined ? null : endedAt - startedAt);
  const reportedDuration =
    duration !== null && duration >= MIN_REPORTED_DURATION_MS ? duration : null;

  if (state === "completed") {
    return reportedDuration === null
      ? null
      : { kind: "settled", durationMs: reportedDuration, failure: null, stopped: false };
  }

  if (state === "stopped") {
    return {
      kind: "settled",
      durationMs: reportedDuration,
      failure: failureNotice({ class: "aborted", message: "" }).text,
      stopped: true,
    };
  }

  const failure = runFailure(run);

  return {
    kind: "settled",
    durationMs: reportedDuration,
    failure: failure === undefined ? "The run failed." : failureNotice(failure).text,
    stopped: false,
  };
}
