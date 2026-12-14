import type { ChatsRunView, ChatsStep, ChatsTurn } from "@nyte-ai/sdk/server";
import { MIN_REPORTED_DURATION_MS } from "../lib/constants.ts";
import { codeMentions, shownMentions } from "../lib/mentions.ts";
import type { Span } from "../lib/mentions.ts";
import { toolCard } from "../lib/tool-card.ts";
import type { ToolCall, ToolCardModel } from "../lib/tool-card.ts";
import { liveRun } from "./chat.ts";
import type { ChatView, LiveItem, TurnWork } from "./chat.ts";

export type Block =
  | {
      readonly kind: "user";
      readonly key: string;
      readonly text: string;
      /** Where the mentions are in `text`, each shown as `/skill` or `@path`. */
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
  /** Older turns are left for `turns.list`. */
  readonly earlier: boolean;
}

export interface TranscriptInput {
  readonly view: ChatView | null;
  /** The chat waits on the owner: an activity record of it is blocked. */
  readonly asking: boolean;
  readonly unsent: readonly { readonly id: string; readonly text: string }[];
  readonly expanded: boolean;
  /** Tool output read whole, by the entry of the call's result. */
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

export function deriveTranscript(input: TranscriptInput): TranscriptModel {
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

      turns.push({
        key: turn.id,
        blocks: turnBlocks(turn, work, live, input),
        status: ends ? turnStatus(run, turn === latest && input.asking, live) : null,
      });
    }
  }

  if (input.unsent.length > 0) {
    turns.push({
      key: "unsent",
      blocks: input.unsent.map((message): Block => ({
        kind: "user",
        key: message.id,
        ...shownMentions(message.text, input.cwd),
        pending: true,
        cut: false,
      })),
      status: null,
    });
  }

  return { turns, earlier: view?.earlier !== null && view !== null };
}

function turnBlocks(
  turn: ChatsTurn,
  work: TurnWork | null,
  live: readonly LiveItem[],
  input: TranscriptInput,
): readonly Block[] {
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

  if (work?.earlier !== null && work !== null) {
    blocks.push({ kind: "note", key: `${turn.id}:earlier`, text: "earlier steps not shown" });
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
    blocks.push(
      item.kind === "thinking"
        ? { kind: "thinking", key: `${turn.id}:live:${item.id}`, text: item.text, live: true }
        : {
            kind: "text",
            key: `${turn.id}:live:${item.id}`,
            text: codeMentions(item.text, input.cwd),
            live: true,
            cut: false,
          },
    );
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

function stepBlock(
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
