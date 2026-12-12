import { expect, test } from "vitest";
import type { PromptHistory } from "../../src/view/prompt-history.ts";
import { NO_RECALL, recallTyped, stepRecall } from "../../src/view/prompt-recall.ts";
import type {
  PromptRecall,
  PromptRecallEffect,
  PromptRecallEvent,
} from "../../src/view/prompt-recall.ts";
import { EMPTY_DRAFT, nextDraft, textView } from "../../src/view/queued-edit.ts";
import type { ComposerDraft } from "../../src/view/queued-edit.ts";

const HISTORY: PromptHistory = { prompts: ["Third.", "Second.", "First."], rest: [], before: null };

const MORE: PromptHistory = { prompts: ["Third."], rest: [], before: "entry_older" };

const DRAFT: ComposerDraft = { ...EMPTY_DRAFT, composer: textView("mine") };

type Event = PromptRecallEvent | { readonly kind: "typed"; readonly text: string };

const typed = (text: string): Event => ({ kind: "typed", text });

const recall = (direction: "older" | "newer", loaded: PromptHistory = HISTORY): Event => ({
  kind: "recall",
  direction,
  loaded,
});

function effectName(effect: PromptRecallEffect): string {
  return effect.kind === "read-prompts" ? `read ${String(effect.token)}` : effect.message;
}

function after(events: readonly Event[]) {
  let state: PromptRecall = NO_RECALL;
  let draft = DRAFT;
  let effects: readonly PromptRecallEffect[] = [];
  let handled = true;

  for (const event of events) {
    if (event.kind === "typed") {
      const next = nextDraft(draft, {
        kind: "typed",
        document: { text: event.text, selectionStart: 0, selectionEnd: 0 },
      });
      state = recallTyped(state, draft, next);
      draft = next;
      continue;
    }
    const next = stepRecall(state, draft, event);
    state = next.state;
    draft = next.draft;
    effects = next.effects;
    handled = next.handled;
  }

  return {
    shown: (draft.edit?.view ?? draft.composer).document.text,
    reading: state.reading,
    effects: effects.map(effectName),
    handled,
  };
}

const QUIET = { reading: null, effects: [], handled: true };

test.each<{
  readonly name: string;
  readonly events: readonly Event[];
  readonly expected: Partial<ReturnType<typeof after>>;
}>([
  {
    name: "older shows the newest prompt, then each before it, and stops at the oldest",
    events: [recall("older"), recall("older"), recall("older")],
    expected: { shown: "First." },
  },
  {
    name: "older past the oldest passes the key on",
    events: [recall("older"), recall("older"), recall("older"), recall("older")],
    expected: { shown: "First.", handled: false },
  },
  {
    name: "newer after the newest prompt brings the draft back",
    events: [recall("older"), recall("older"), recall("newer"), recall("newer")],
    expected: { shown: "mine" },
  },
  {
    name: "a recalled prompt the person edited still steps back to the draft",
    events: [recall("older"), typed("Third, edited."), recall("newer")],
    expected: { shown: "mine" },
  },
  {
    name: "an edited prompt comes back as edited",
    events: [recall("older"), typed("Third, edited."), recall("older"), recall("newer")],
    expected: { shown: "Third, edited." },
  },
  {
    name: "newer with no walk passes the key on",
    events: [recall("newer")],
    expected: { shown: "mine", handled: false },
  },
  {
    name: "older with no prompts passes the key on",
    events: [recall("older", { prompts: [], rest: [], before: null })],
    expected: { shown: "mine", handled: false },
  },
  {
    name: "older past what is loaded reads earlier turns",
    events: [recall("older", MORE), recall("older", MORE)],
    expected: { shown: "Third.", reading: 1, effects: ["read 1"] },
  },
  {
    name: "the read's answer goes on with the walk",
    events: [
      recall("older", MORE),
      recall("older", MORE),
      { kind: "prompts-read", token: 1, direction: "older", history: HISTORY },
    ],
    expected: { shown: "Second." },
  },
  {
    name: "typing drops a read in flight, and its answer changes nothing",
    events: [
      recall("older", MORE),
      recall("older", MORE),
      typed("Third!"),
      { kind: "prompts-read", token: 1, direction: "older", history: HISTORY },
    ],
    expected: { shown: "Third!" },
  },
  {
    name: "a read that fails says so",
    events: [
      recall("older", MORE),
      recall("older", MORE),
      { kind: "prompts-failed", token: 1, message: "Couldn't read earlier prompts: offline" },
    ],
    expected: { shown: "Third.", effects: ["Couldn't read earlier prompts: offline"] },
  },
  {
    name: "sending ends the walk, so the next older starts from the newest prompt",
    events: [recall("older"), recall("older"), { kind: "ended" }, recall("older")],
    expected: { shown: "Third." },
  },
])("$name", (row) => {
  expect(after(row.events)).toEqual({ ...QUIET, ...row.expected });
});
