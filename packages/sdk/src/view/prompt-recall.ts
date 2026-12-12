import { hasMore } from "./prompt-history.ts";
import type { PromptHistory, RecallDirection } from "./prompt-history.ts";
import { shownView, textView } from "./queued-edit.ts";
import type { ComposerDraft, ComposerView } from "./queued-edit.ts";

/**
 * Adapted from the old `composer-session.ts`: the walk through earlier prompts with Ctrl+Alt+Up
 * and Ctrl+Alt+Down. The draft the walk started from comes back after the newest prompt, and a
 * recalled prompt the person edited keeps the edit while the walk goes on.
 */
interface Walking {
  readonly position: number;
  readonly saved: ComposerView;
  readonly history: PromptHistory;
  readonly edits: ReadonlyMap<number, ComposerView>;
}

/** The walk through earlier prompts, as {@linkcode stepRecall} steps it. */
export interface PromptRecall {
  readonly recall: Walking | null;
  readonly reading: number | null;
  readonly token: number;
}

/** A {@linkcode PromptRecall} with no walk going. */
export const NO_RECALL: PromptRecall = { recall: null, reading: null, token: 0 };

/** What moves a recall, for {@linkcode stepRecall}. */
export type PromptRecallEvent =
  | { readonly kind: "recall"; readonly direction: RecallDirection; readonly loaded: PromptHistory }
  | {
      readonly kind: "prompts-read";
      readonly token: number;
      readonly direction: RecallDirection;
      readonly history: PromptHistory;
    }
  | { readonly kind: "prompts-failed"; readonly token: number; readonly message: string }
  | { readonly kind: "ended" };

/** Work a recall step asks the caller to do: read more prompts, or show a notice. */
export type PromptRecallEffect =
  | {
      readonly kind: "read-prompts";
      readonly token: number;
      readonly direction: RecallDirection;
      readonly history: PromptHistory;
      readonly count: number;
    }
  | { readonly kind: "notice"; readonly message: string };

/** The result of {@linkcode stepRecall}: the new state and draft, and the effects to run. */
export interface RecallStep {
  readonly state: PromptRecall;
  readonly draft: ComposerDraft;
  readonly effects: readonly PromptRecallEffect[];
  readonly handled: boolean;
}

/** Steps the walk through earlier prompts by one {@linkcode PromptRecallEvent}. */
export function stepRecall(
  state: PromptRecall,
  draft: ComposerDraft,
  event: PromptRecallEvent,
): RecallStep {
  switch (event.kind) {
    case "recall":
      return recall(state, draft, event.direction, event.loaded);
    case "prompts-read":
      return event.token === state.reading
        ? walk({ ...state, reading: null }, draft, event.history, event.direction)
        : step(state, draft);
    case "prompts-failed":
      return event.token === state.reading
        ? step({ ...state, reading: null }, draft, [{ kind: "notice", message: event.message }])
        : step(state, draft);
    case "ended":
      return step({ ...state, recall: null, reading: null }, draft);
    default: {
      const _exhaustive: never = event;

      return _exhaustive;
    }
  }
}

/** Typing drops a read in flight, so its answer can't replace what was just typed. */
export function recallTyped(
  state: PromptRecall,
  before: ComposerDraft,
  after: ComposerDraft,
): PromptRecall {
  return state.reading === null ||
    shownView(before).document.text === shownView(after).document.text
    ? state
    : { ...state, reading: null };
}

function step(
  state: PromptRecall,
  draft: ComposerDraft,
  effects: readonly PromptRecallEffect[] = [],
  handled = true,
): RecallStep {
  return { state, draft, effects, handled };
}

function updateShown(
  draft: ComposerDraft,
  update: (view: ComposerView) => ComposerView,
): ComposerDraft {
  return draft.edit === undefined
    ? { ...draft, composer: update(draft.composer) }
    : { ...draft, edit: { ...draft.edit, view: update(draft.edit.view) } };
}

function recall(
  state: PromptRecall,
  draft: ComposerDraft,
  direction: RecallDirection,
  loaded: PromptHistory,
): RecallStep {
  const walking = state.recall;
  const history = walking?.history ?? loaded;
  const older = walking === null ? 0 : walking.position + 1;

  if (direction === "newer" || older < history.prompts.length || !hasMore(history)) {
    return walk(state, draft, history, direction);
  }

  if (state.reading !== null) return step(state, draft);
  const token = state.token + 1;

  return step({ ...state, token, reading: token }, draft, [
    { kind: "read-prompts", token, direction, history, count: older + 1 },
  ]);
}

function walk(
  state: PromptRecall,
  draft: ComposerDraft,
  history: PromptHistory,
  direction: RecallDirection,
): RecallStep {
  const walking = state.recall;
  const from = walking?.position;
  const count = history.prompts.length;

  const position =
    direction === "newer"
      ? from === undefined || from === 0
        ? undefined
        : from - 1
      : count === 0
        ? undefined
        : Math.min(from === undefined ? 0 : from + 1, count - 1);
  const settled = { ...state, reading: null };

  if (position === from) return step(settled, draft, [], false);
  const shown = shownView(draft);
  const saved = walking?.saved ?? shown;
  const edits = new Map(walking?.edits);

  if (from !== undefined && shown.document.text !== history.prompts[from]) edits.set(from, shown);

  const view =
    position === undefined
      ? saved
      : (edits.get(position) ?? textView(history.prompts[position] ?? ""));

  return step(
    { ...settled, recall: position === undefined ? null : { position, saved, history, edits } },
    updateShown(draft, (current) => ({ ...current, document: view.document })),
  );
}
