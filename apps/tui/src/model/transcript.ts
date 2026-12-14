import type { ChatsRunView, ChatsStep, ChatsTurn } from "@nyte-ai/sdk/server";
import { MIN_REPORTED_DURATION_MS } from "../lib/constants.ts";
import { codeMentions, shownMentions } from "../lib/mentions.ts";
import type { Span } from "../lib/mentions.ts";
import { sameValue } from "../lib/same.ts";
import { toolCard } from "../lib/tool-card.ts";
import type { ToolCall, ToolCardModel } from "../lib/tool-card.ts";
import { liveRun } from "./chat.ts";
import type { ChatView, LiveItem, TurnWork } from "./chat.ts";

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
  | { readonly kind: "thinking"; readonly startedAt: number }
  | { readonly kind: "waiting" }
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

const CALL = "call:";

const GOING: ReadonlySet<string | undefined> = new Set([
  "queued",
  "running",
  "stopping",
  "unresponsive",
]);

export function callId(step: ChatsStep): string {
  return step.key.startsWith(CALL) ? step.key.slice(CALL.length) : step.key;
}

const transcripts = new WeakMap<
  ChatView,
  { readonly input: TranscriptInput; readonly model: TranscriptModel }
>();

const turnModels = new WeakMap<ChatsTurn, TurnModel>();

const stepBlocks = new WeakMap<
  ChatsStep,
  {
    readonly turn: string;
    readonly expanded: boolean;
    readonly cwd: string;
    readonly output: string | undefined;
    readonly whole: string | undefined;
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

function buildTranscript(
  input: TranscriptInput,
  before: TranscriptModel | undefined,
): TranscriptModel {
  const { view } = input;
  const turns: TurnModel[] = [];

  if (view !== null) {
    const latest = view.turns.at(-1);
    const active = liveRun(view);

    for (const [index, turn] of view.turns.entries()) {
      if (turn.id === input.editing) break;
      const run = turn === latest && active !== null ? active : view.runs.get(turn.run);
      const activeRunId = run?.id ?? turn.run;
      const ends = view.turns[index + 1]?.run !== turn.run;
      const work = view.work.get(turn.id) ?? null;
      const live =
        turn !== latest
          ? []
          : work?.live?.run === activeRunId
            ? work.live.items
            : view.live?.run === activeRunId
              ? view.live.items
              : [];

      turns.push(
        keepTurn(
          turn,
          {
            key: turn.id,
            blocks: turnBlocks(turn, work, live, input),
            status: ends ? turnStatus(run, turn === latest && input.asking, live) : null,
          },
          turnModels.get(turn),
        ),
      );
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
  turn: ChatsTurn,
  work: TurnWork | null,
  live: readonly LiveItem[],
  input: TranscriptInput,
): readonly Block[] {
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

  const liveTools = new Map(
    live.filter((item) => item.kind === "tool").map((item) => [item.id, item.text]),
  );

  for (const step of work?.steps ?? []) {
    if (step.kind === "text" && step.entry === turn.answer?.id) continue;
    const block = stepBlock(turn, step, liveTools, input);

    if (block !== null) blocks.push(block);
  }

  for (const item of live) {
    if (item.text === "" || item.kind === "tool" || item.kind === "retry") continue;
    const key = `${turn.id}:live:${item.id}`;

    blocks.push(
      textBlock(item, key, input.cwd, () =>
        item.kind === "thinking"
          ? { kind: "thinking", key, text: item.text, live: true }
          : { kind: "text", key, text: codeMentions(item.text, input.cwd), live: true, cut: false },
      ),
    );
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

function stepBlock(
  turn: ChatsTurn,
  step: ChatsStep,
  liveTools: ReadonlyMap<string, string>,
  input: TranscriptInput,
): Block | null {
  const output = step.kind === "tool" ? liveTools.get(callId(step)) : undefined;
  const whole =
    step.kind === "tool" && step.result !== undefined ? input.whole.get(step.result) : undefined;
  const held = stepBlocks.get(step);

  if (
    held !== undefined &&
    held.turn === turn.id &&
    held.expanded === input.expanded &&
    held.cwd === input.cwd &&
    held.output === output &&
    held.whole === whole
  ) {
    return held.block;
  }

  const block = buildStepBlock(turn, step, liveTools, input);

  stepBlocks.set(step, {
    turn: turn.id,
    expanded: input.expanded,
    cwd: input.cwd,
    output,
    whole,
    block,
  });

  return block;
}

function buildStepBlock(
  turn: ChatsTurn,
  step: ChatsStep,
  liveTools: ReadonlyMap<string, string>,
  input: TranscriptInput,
): Block | null {
  const key = `${turn.id}:${step.key}`;

  switch (step.kind) {
    case "thinking":
      return step.text === undefined || step.text === ""
        ? null
        : { kind: "thinking", key, text: step.text, live: false };
    case "text":
      return step.text === undefined || step.text === ""
        ? null
        : {
            kind: "text",
            key,
            text: codeMentions(step.text, input.cwd),
            live: false,
            cut: step.clipped !== undefined,
          };
    case "compaction":
      return { kind: "note", key, text: "The chat was compacted here." };
    case "tool": {
      const id = callId(step);
      const running = step.result === undefined;
      const whole = step.result === undefined ? undefined : input.whole.get(step.result);
      const call: ToolCall = {
        name: step.name ?? "tool",
        label: step.label ?? step.name ?? "tool",
        input: step.input ?? null,
        state: running ? "running" : step.outcome === "error" ? "error" : "ok",
        output: running ? (liveTools.get(id) ?? "") : (whole ?? step.text ?? ""),
        clipped: running || whole !== undefined ? null : (step.clipped ?? null),
        edits: step.edits ?? [],
      };

      return { kind: "tool", key, card: toolCard(call, input.expanded, input.cwd) };
    }

    default: {
      const _exhaustive: never = step.kind;

      return _exhaustive;
    }
  }
}

function turnStatus(
  run: ChatsRunView | undefined,
  asking: boolean,
  live: readonly LiveItem[],
): TurnStatus | null {
  if (run === undefined || run.partial === true) return null;
  const startedAt = Date.parse(run.created_at);

  if (GOING.has(run.status)) {
    if (asking) return { kind: "waiting" };

    if (run.status === "stopping") return { kind: "working", activity: "Stopping", startedAt };
    if (run.status === "unresponsive") {
      return { kind: "working", activity: "Not responding; stop again to force it", startedAt };
    }
    if (live.some((item) => item.kind === "retry")) {
      return { kind: "working", activity: "Retrying", startedAt };
    }
    const thinking = live.at(-1)?.kind === "thinking";

    return thinking
      ? { kind: "thinking", startedAt }
      : {
          kind: "working",
          activity: run.status === "queued" ? "Waiting for the engine" : null,
          startedAt,
        };
  }

  const duration = run.ended_at === undefined ? null : Date.parse(run.ended_at) - startedAt;

  if (run.status === "completed" && (duration === null || duration < MIN_REPORTED_DURATION_MS)) {
    return null;
  }

  return {
    kind: "settled",
    durationMs: duration !== null && duration >= MIN_REPORTED_DURATION_MS ? duration : null,
    failure:
      run.status === "failed"
        ? (run.error ?? "The run failed.")
        : run.status === "stopped"
          ? "Run stopped."
          : null,
    stopped: run.status === "stopped",
  };
}
