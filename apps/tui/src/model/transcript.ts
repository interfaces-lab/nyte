import type {
  ChatsLive,
  ChatsRetry,
  ChatsRunView,
  ChatsStep,
  ChatsTurn,
  IdEntry,
} from "@nyte-ai/sdk/server";
import {
  failureNotice,
  partKey,
  runFailure,
  runSpan,
  transcriptTurns,
  waitingLabel,
} from "@nyte-ai/sdk/view";
import type { Message, TurnSteps, TurnView } from "@nyte-ai/sdk/view";
import { MIN_REPORTED_DURATION_MS } from "../lib/constants.ts";
import { codeMentions, shownMentions } from "../lib/mentions.ts";
import type { Span } from "../lib/mentions.ts";
import { sameValue } from "../lib/same.ts";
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

const transcripts = new WeakMap<
  ChatView,
  { readonly input: TranscriptInput; readonly model: TranscriptModel }
>();

const turnModels = new WeakMap<ChatsTurn, TurnModel>();

const runViewCache = new WeakMap<
  ChatsTurn,
  {
    readonly turns: readonly ChatsTurn[];
    readonly run: ChatsRunView | undefined;
    readonly works: readonly (TurnWork | null)[];
    readonly live: ChatsLive | undefined;
    readonly views: readonly TurnView[];
  }
>();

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

const textBlocks = new WeakMap<
  object,
  { readonly key: string; readonly cwd: string; readonly block: Block }
>();

function textBlock(source: object, key: string, cwd: string, build: () => Block): Block {
  const held = textBlocks.get(source);

  if (held !== undefined && held.key === key && held.cwd === cwd) return held.block;
  const block = build();

  textBlocks.set(source, { key, cwd, block });

  return block;
}

function sameItems<T>(a: readonly T[], b: readonly T[]): boolean {
  return a.length === b.length && a.every((item, index) => item === b[index]);
}

export function deriveTranscript(input: TranscriptInput): TranscriptModel {
  const held = input.view === null ? undefined : transcripts.get(input.view);

  if (
    held !== undefined &&
    held.input.asking === input.asking &&
    held.input.expanded === input.expanded &&
    held.input.whole === input.whole &&
    held.input.cwd === input.cwd &&
    held.input.editing === input.editing &&
    sameItems(held.input.unsent, input.unsent)
  ) {
    return held.model;
  }
  const model = buildTranscript(input, held?.model);

  if (input.view !== null) transcripts.set(input.view, { input, model });

  return model;
}

function keepTurn(
  source: ChatsTurn | null,
  next: TurnModel,
  before: TurnModel | undefined,
): TurnModel {
  const kept =
    before !== undefined &&
    before.key === next.key &&
    sameItems(before.blocks, next.blocks) &&
    sameValue(before.status, next.status)
      ? before
      : next;

  if (source !== null) turnModels.set(source, kept);

  return kept;
}

function turnsBeforeEdit(
  turns: readonly ChatsTurn[],
  editing: string | null,
): readonly ChatsTurn[] {
  if (editing === null) return turns;
  const cut = turns.findIndex((turn) => turn.id === editing);

  return cut === -1 ? turns : turns.slice(0, cut);
}

function groupByRun(turns: readonly ChatsTurn[]): readonly (readonly ChatsTurn[])[] {
  const groups: ChatsTurn[][] = [];

  for (const turn of turns) {
    const open = groups.at(-1);

    if (open !== undefined && open[0]?.run === turn.run) open.push(turn);
    else groups.push([turn]);
  }

  return groups;
}

function deriveRunViews(
  turns: readonly ChatsTurn[],
  run: ChatsRunView | undefined,
  works: readonly (TurnWork | null)[],
  live: ChatsLive | undefined,
): readonly TurnView[] {
  const first = turns[0];

  if (first === undefined) return [];
  const held = runViewCache.get(first);

  if (
    held !== undefined &&
    held.run === run &&
    held.live === live &&
    sameItems(held.turns, turns) &&
    sameItems(held.works, works)
  ) {
    return held.views;
  }

  const work = new Map<IdEntry, TurnSteps>();

  for (let index = 0; index < turns.length; index += 1) {
    const turn = turns[index];

    if (turn !== undefined) {
      work.set(turn.id, { status: "ready", data: { steps: works[index]?.steps ?? [] } });
    }
  }

  const views = transcriptTurns({
    turns,
    runs: run === undefined ? [] : [run],
    work,
    live,
  });

  runViewCache.set(first, { turns, run, works, live, views });

  return views;
}

function buildTranscript(
  input: TranscriptInput,
  before: TranscriptModel | undefined,
): TranscriptModel {
  const { view } = input;
  const turns: TurnModel[] = [];

  if (view !== null) {
    const visible = turnsBeforeEdit(view.turns, input.editing);
    const groups = groupByRun(visible);
    const active = liveRun(view);

    for (let groupIndex = 0; groupIndex < groups.length; groupIndex += 1) {
      const group = groups[groupIndex];

      if (group === undefined || group.length === 0) continue;
      const isLastGroup = groupIndex === groups.length - 1;
      const latest = group.at(-1);
      const first = group[0];

      if (latest === undefined || first === undefined) continue;
      const run = isLastGroup && active !== null ? active : view.runs.get(first.run);
      const activeRunId = run?.id ?? first.run;
      const works = group.map((turn) => view.work.get(turn.id) ?? null);
      const latestWork = works.at(-1) ?? null;
      const live = !isLastGroup
        ? undefined
        : latestWork?.live?.run === activeRunId
          ? latestWork.live
          : view.live?.run === activeRunId
            ? view.live
            : undefined;
      const runViews = deriveRunViews(group, run, works, live);

      for (let index = 0; index < runViews.length; index += 1) {
        const turnView = runViews[index];
        const work = works[index] ?? null;

        if (turnView === undefined) continue;
        const isLatest = isLastGroup && turnView.latest;

        turns.push(
          keepTurn(
            turnView.turn,
            {
              key: turnView.turn.id,
              blocks: turnBlocks(turnView, work, input),
              status: turnView.lastOfRun
                ? turnStatus(turnView, isLatest && input.asking, isLatest ? live : undefined)
                : null,
            },
            turnModels.get(turnView.turn),
          ),
        );
      }
    }
  }

  if (input.unsent.length > 0) {
    turns.push(
      keepTurn(
        null,
        {
          key: "unsent",
          blocks: input.unsent.map((message) =>
            textBlock(message, message.id, input.cwd, () => ({
              kind: "user",
              key: message.id,
              ...shownMentions(message.text, input.cwd),
              pending: true,
              cut: false,
            })),
          ),
          status: null,
        },
        before?.turns.at(-1),
      ),
    );
  }

  const earlier = view?.earlier !== null && view !== null;

  return before !== undefined && before.earlier === earlier && sameItems(before.turns, turns)
    ? before
    : { turns, earlier };
}

function turnBlocks(
  turnView: TurnView,
  work: TurnWork | null,
  input: TranscriptInput,
): readonly Block[] {
  const { turn } = turnView;
  const blocks: Block[] = [];

  if (turn.text !== undefined || turn.files !== undefined) {
    blocks.push(
      textBlock(turn, turn.id, input.cwd, () => ({
        kind: "user",
        key: turn.id,
        ...shownMentions(turn.text ?? "", input.cwd),
        pending: false,
        cut: turn.clipped !== undefined,
      })),
    );
  }

  if (work?.earlier !== null && work !== null) {
    blocks.push(
      textBlock(work, `${turn.id}:earlier`, "", () => ({
        kind: "note",
        key: `${turn.id}:earlier`,
        text: "earlier steps not shown",
      })),
    );
  }

  const stepsByKey = new Map((work?.steps ?? []).map((step) => [step.key, step]));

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
    blocks.push(
      textBlock(answer, answer.id, input.cwd, () => ({
        kind: "text",
        key: answer.id,
        text: codeMentions(answer.text, input.cwd),
        live: false,
        cut: answer.clipped !== undefined,
      })),
    );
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
      const key = `${turn.id}:${partKey(message)}`;

      return {
        kind: "thinking",
        key,
        text: message.state.markdown,
        live: message.status.kind === "live",
      };
    }
    case "text": {
      if (message.state.markdown === "") return null;
      const key = `${turn.id}:${partKey(message)}`;

      return {
        kind: "text",
        key,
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
      return { kind: "retrying", retry: turnView.retry, startedAt };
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
