import { hasMore } from "./prompt-history.ts";
import type { PromptHistory, RecallDirection } from "./prompt-history.ts";
import { shownView, textView } from "./queued-edit.ts";
import type { ComposerDraft, ComposerView } from "./queued-edit.ts";

interface Walking {
  readonly position: number;
  readonly saved: ComposerView;
  readonly history: PromptHistory;
  readonly edits: ReadonlyMap<number, ComposerView>;
}

export interface PromptRecall {
  readonly recall: Walking | null;
  readonly reading: number | null;
  readonly token: number;
}

export const NO_RECALL: PromptRecall = { recall: null, reading: null, token: 0 };

export type PromptRecallEvent =
  | { readonly kind: "recall"; readonly direction: RecallDirection; readonly loaded: PromptHistory }
  | {
      readonly kind: "prompts-read";
      readonly token: number;
      readonly direction: RecallDirection;
      readonly history: PromptHistory;
    }
  | { readonly kind: "prompts-failed"; readonly token: number; readonly message: string }
  | { readonly kind: "ended" }
  | { readonly kind: "left" };

export type PromptRecallEffect =
  | {
      readonly kind: "read-prompts";
      readonly token: number;
      readonly direction: RecallDirection;
      readonly history: PromptHistory;
      readonly count: number;
    }
  | { readonly kind: "notice"; readonly message: string };

export interface RecallStep {
  readonly state: PromptRecall;
  readonly draft: ComposerDraft;
  readonly effects: readonly PromptRecallEffect[];
  readonly handled: boolean;
}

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
    case "left":
      return step({ ...state, recall: null, reading: null }, withDraftBack(state.recall, draft));
    default: {
      const _exhaustive: never = event;

      return _exhaustive;
    }
  }
}

/** Whether the composer shows a recalled prompt that wasn't changed since. */
export function showsRecalled(state: PromptRecall, draft: ComposerDraft): boolean {
  const { recall } = state;

  return (
    recall !== null &&
    shownView(draft).document.text === (recall.history.prompts[recall.position] ?? "")
  );
}

function withDraftBack(walking: Walking | null, draft: ComposerDraft): ComposerDraft {
  if (walking === null) return draft;
  const { text } = shownView(draft).document;
  const saved = walking.saved.document;
  const document =
    text === (walking.history.prompts[walking.position] ?? "") || text.trim() === ""
      ? saved
      : saved.text.trim() === ""
        ? undefined
        : textView(`${text}\n\n${saved.text}`).document;

  return document === undefined ? draft : updateShown(draft, (view) => ({ ...view, document }));
}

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
