import { expect, test } from "vitest";
import type { UserMessage } from "@nyte-ai/plugin/client/presentation";
import { asId } from "@nyte-ai/schema";
import type { ComposerViewState } from "../../panes/session-view-state.ts";
import type { ComposerSubmission } from "../../panes/composer-document.ts";
import type { SessionDraft } from "../../panes/composer-draft.ts";
import type { PromptHistory } from "./composer-history.ts";
import { CLOSED_SESSION, stepSession } from "./composer-session.ts";
import type {
  ComposerSession,
  ComposerSessionEffect,
  ComposerSessionEvent,
  EditSaved,
} from "./composer-session.ts";

const QUEUED: UserMessage = {
  id: asId<"message">("queued"),
  turn: asId<"turn">("turn"),
  at: 1,
  kind: "user",
  content: "Then run the tests.",
  source: { kind: "user" },
  delivery: "queue",
  status: { kind: "pending", schedule: { kind: "next-turn", reason: "requested" }, covered: true },
  siblings: { index: 0, count: 1, ids: [] },
};

const SUBMISSION: ComposerSubmission = { text: "Then lint.", references: [], parts: [] };

const HISTORY: PromptHistory = { prompts: ["Third.", "Second.", "First."], before: null };

const MORE: PromptHistory = { prompts: ["Third."], before: asId<"message">("older") };

function view(text: string): ComposerViewState {
  return { draft: text, attachments: [], selectionStart: text.length, selectionEnd: text.length };
}

const DRAFT: SessionDraft = {
  composer: view("mine"),
  edit: null,
  notice: null,
  sending: [],
  omitted: 0,
};

const typed = (text: string): ComposerSessionEvent => ({
  kind: "typed",
  document: { text, selectionStart: text.length, selectionEnd: text.length },
});

const edit: ComposerSessionEvent = { kind: "edit", message: QUEUED, asking: false };

const held = (token: number): ComposerSessionEvent => ({
  kind: "hold-answered",
  token,
  answer: { kind: "held" },
});

const ended = (token: number): ComposerSessionEvent => ({
  kind: "hold-answered",
  token,
  answer: { kind: "ended", notice: "That message was already sent." },
});

const recall = (
  direction: "older" | "newer",
  loaded: PromptHistory = HISTORY,
): ComposerSessionEvent => ({ kind: "recall", direction, loaded });

const save: ComposerSessionEvent = { kind: "save", submission: SUBMISSION, delivery: "queue" };

function effectName(effect: ComposerSessionEffect): string {
  switch (effect.kind) {
    case "hold":
    case "release":
      return `${effect.kind} ${String(effect.token)}`;
    case "save":
      return effect.held === null
        ? `save ${String(effect.token)} through revise`
        : `save ${String(effect.token)} through hold ${String(effect.held)}`;
    case "read-prompts":
      return `read ${String(effect.token)}`;
    case "focus":
    case "revised":
      return effect.kind;
    default: {
      const _exhaustive: never = effect;

      return _exhaustive;
    }
  }
}

function after(events: readonly ComposerSessionEvent[]) {
  let state: ComposerSession = CLOSED_SESSION;
  let draft = DRAFT;
  let effects: readonly ComposerSessionEffect[] = [];
  let handled = true;

  for (const event of [{ kind: "shown" } as const, ...events]) {
    const next = stepSession(state, draft, event);
    state = next.state;
    draft = next.draft;
    effects = next.effects;
    handled = next.handled;
  }

  const shown = draft.edit?.view ?? draft.composer;

  return {
    shown: shown.draft,
    hold: state.hold === null ? null : `${state.hold.phase} ${String(state.hold.token)}`,
    notice: draft.notice?.message ?? null,
    reading: state.reading,
    effects: effects.map(effectName),
    handled,
  };
}

const QUIET = { hold: null, notice: null, reading: null, effects: [], handled: true };

test.each<{
  readonly name: string;
  readonly events: readonly ComposerSessionEvent[];
  readonly expected: Partial<ReturnType<typeof after>>;
}>([
  {
    name: "Edit opens the queued message and asks the host to hold it",
    events: [edit],
    expected: { shown: "Then run the tests.", hold: "asking 1", effects: ["hold 1", "focus"] },
  },
  {
    name: "the hold the host grants is kept",
    events: [edit, held(1)],
    expected: { shown: "Then run the tests.", hold: "held 1" },
  },
  {
    name: "a hold granted after the edit was cancelled is released",
    events: [edit, { kind: "edit-cancelled" }, held(1)],
    expected: { shown: "mine", effects: ["release 1"] },
  },
  {
    name: "an answer to an older hold is released and the newer hold stays asked",
    events: [edit, { kind: "edit-cancelled" }, edit, held(1)],
    expected: { shown: "Then run the tests.", hold: "asking 2", effects: ["release 1"] },
  },
  {
    name: "a hold the message outran ends the edit with the reason",
    events: [edit, ended(1)],
    expected: { shown: "mine", notice: "That message was already sent." },
  },
  {
    name: "a save once the hold arrived goes through the hold",
    events: [edit, held(1), save],
    expected: {
      shown: "Then run the tests.",
      hold: "saving 2",
      effects: ["save 2 through hold 1"],
    },
  },
  {
    name: "a save before the hold arrived goes through revise, and the late hold is released",
    events: [edit, save, held(1)],
    expected: { shown: "Then run the tests.", hold: "saving 2", effects: ["release 1"] },
  },
  {
    name: "a hold lost while saving is ignored",
    events: [edit, held(1), save, ended(1)],
    expected: { shown: "Then run the tests.", hold: "saving 2" },
  },
  {
    name: "a refused save holds the message again and says why",
    events: [
      edit,
      held(1),
      save,
      { kind: "saved", token: 2, saved: { kind: "refused", message: "Couldn't update." } },
    ],
    expected: {
      shown: "Then run the tests.",
      hold: "asking 3",
      notice: "Couldn't update.",
      effects: ["hold 3", "focus"],
    },
  },
  {
    name: "a revised save ends the edit",
    events: [edit, held(1), save, { kind: "saved", token: 2, saved: { kind: "revised" } }],
    expected: { shown: "mine", effects: ["focus", "revised"] },
  },
  {
    name: "a save that found the message sent ends the edit with the reason",
    events: [edit, typed("Edited."), save, { kind: "saved", token: 2, saved: { kind: "sent" } }],
    expected: {
      shown: "Edited.\nmine",
      notice: "That message was already sent.",
      effects: ["focus"],
    },
  },
  {
    name: "closing the composer releases the hold",
    events: [edit, held(1), { kind: "closed" }],
    expected: { shown: "mine", effects: ["release 1"] },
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
    expected: { shown: "Third.", notice: "Couldn't read earlier prompts: offline" },
  },
  {
    name: "a save waits for files still being read",
    events: [edit, held(1), { kind: "intake", event: { kind: "reading" } }, save],
    expected: { shown: "Then run the tests.", hold: "held 1" },
  },
  {
    name: "closing while a save runs keeps the edit open and the save running",
    events: [edit, typed("Edited."), save, { kind: "closed" }],
    expected: { shown: "Edited.", hold: "saving 2" },
  },
  {
    name: "a save that outlived its composer and revised the message leaves only the person's text",
    events: [
      edit,
      typed("Edited."),
      save,
      { kind: "closed" },
      { kind: "saved", token: 2, saved: { kind: "revised" } },
    ],
    expected: { shown: "mine", effects: ["revised"] },
  },
  {
    name: "a save that outlived its composer and was refused folds the edit into the person's text",
    events: [
      edit,
      typed("Edited."),
      save,
      { kind: "closed" },
      { kind: "saved", token: 2, saved: { kind: "refused", message: "Couldn't update." } },
    ],
    expected: { shown: "Edited.\nmine" },
  },
  {
    name: "files are refused while a save runs",
    events: [edit, held(1), save, { kind: "files" }],
    expected: { shown: "Then run the tests.", hold: "saving 2", handled: false },
  },
])("$name", (row) => {
  expect(after(row.events)).toEqual({ ...QUIET, ...row.expected });
});

test.each<{
  readonly name: string;
  readonly saved: EditSaved;
  readonly grantedFirst: boolean;
  readonly shown: string;
}>([
  { name: "revises it", saved: { kind: "revised" }, grantedFirst: true, shown: "mine" },
  {
    name: "is refused",
    saved: { kind: "refused", message: "Couldn't update." },
    grantedFirst: false,
    shown: "Edited.\nmine",
  },
])(
  "a chat reopened while its closed composer's save runs holds nothing once the save $name (granted first: $grantedFirst)",
  (row) => {
    let closing: ComposerSession = CLOSED_SESSION;
    let reopened: ComposerSession = CLOSED_SESSION;
    let draft = DRAFT;
    const released: string[] = [];

    const drive = (which: "closing" | "reopened", event: ComposerSessionEvent): void => {
      const next = stepSession(which === "closing" ? closing : reopened, draft, event);

      if (which === "closing") closing = next.state;
      else reopened = next.state;
      draft = next.draft;
      released.push(
        ...next.effects.flatMap((effect) =>
          effect.kind === "release" ? [`${which} ${String(effect.token)}`] : [],
        ),
      );
    };

    for (const event of [{ kind: "shown" } as const, edit, held(1), typed("Edited."), save]) {
      drive("closing", event);
    }
    drive("closing", { kind: "closed" });
    drive("reopened", { kind: "shown" });

    if (row.grantedFirst) drive("reopened", held(1));
    drive("closing", { kind: "saved", token: 2, saved: row.saved });
    drive("reopened", row.grantedFirst ? { kind: "draft-changed" } : held(1));

    expect({
      shown: (draft.edit?.view ?? draft.composer).draft,
      holds: [closing.hold, reopened.hold],
      released,
    }).toEqual({ shown: row.shown, holds: [null, null], released: ["reopened 1"] });
  },
);
