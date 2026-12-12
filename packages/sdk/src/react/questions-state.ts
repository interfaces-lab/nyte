import type { ActivityRecord, Params } from "../server/client.ts";
import { useRef, useState } from "react";
import type { ComposerDocumentState } from "../view/composer-document.ts";
import { dockView, stepDock } from "../view/question-dock.ts";
import type {
  DockEvent,
  DockOutcome,
  QuestionAnswers,
  QuestionInfo,
  ReplyState,
  RequestDraft,
} from "../view/question-dock.ts";

const DISMISS_ACTION_IDS = new Set(["dismiss", "skip", "cancel", "decline", "deny"]);

/** What `activity.act` takes to answer `record`, or to dismiss it when `answers` is `null`. */
export function answerParams(
  record: ActivityRecord,
  answers: QuestionAnswers | null,
): Params<"activity.act"> {
  const actions = record.actions ?? [];

  if (answers === null) {
    const dismiss = actions.find((action) => DISMISS_ACTION_IDS.has(action.id.toLowerCase()));

    return dismiss === undefined
      ? { id: record.id, dismiss: true }
      : { id: record.id, action: dismiss.id };
  }

  if ((record.questions ?? []).length > 0) {
    return { id: record.id, answers: answers.map((field) => [...field]) };
  }

  const chosen = answers[0]?.[0] ?? "";
  const matched = actions.find((action) => action.label === chosen);

  return matched === undefined
    ? { id: record.id, text: chosen }
    : { id: record.id, action: matched.id };
}

const BLOCKED = { kind: "blocked" } as const;

type QuestionOutcome =
  | { readonly kind: "blocked" }
  | { readonly kind: "next" }
  | { readonly kind: "sent" }
  | { readonly kind: "failed" };

/**
 * The question a chat waits on and the moves the card makes on it; see {@linkcode useQuestionDock}.
 */
export interface QuestionDock {
  readonly record: ActivityRecord;
  readonly questions: readonly QuestionInfo[];
  /** The record takes an answer in the owner's own words; one with only actions takes those. */
  readonly ownWords: boolean;
  readonly field: QuestionInfo;
  readonly current: number;
  readonly total: number;
  readonly last: boolean;
  readonly document: ComposerDocumentState;
  readonly pending: boolean;
  readonly settled: boolean;
  readonly error: string | undefined;
  readonly answered: readonly boolean[];
  /**
   * Why sending the answers waits, on the last step while a question has neither a choice nor a
   * typed answer; `undefined` otherwise. {@linkcode advance} sends nothing while it is set.
   */
  readonly sendWaits: string | undefined;
  readonly isSelected: (label: string) => boolean;
  readonly select: (label: string) => void;
  readonly changeDocument: (document: ComposerDocumentState) => void;
  readonly jump: (index: number) => void;
  readonly advance: (document?: ComposerDocumentState) => Promise<QuestionOutcome>;
  readonly dismiss: () => Promise<Exclude<QuestionOutcome, { readonly kind: "next" }>>;
}

/**
 * The question a chat is waiting on, its answers so far, and the moves the card and the composer
 * make on it. `undefined` while no question waits.
 */
export function useQuestionDock(
  requests: readonly ActivityRecord[],
  act: (params: Params<"activity.act">) => Promise<void>,
): QuestionDock | undefined {
  const [stored, setStored] = useState<readonly RequestDraft[]>([]);

  const submitting = useRef(false);

  const [reply, setReply] = useState<ReplyState>({ kind: "idle" });

  const view = dockView(requests, stored, reply);

  if (view === undefined) return undefined;

  const step = (event: DockEvent): DockOutcome => {
    const next = stepDock(view, stored, event);

    if (next.drafts !== stored) setStored((current) => stepDock(view, current, event).drafts);

    return next.outcome;
  };

  const sendReply = (outcome: DockOutcome) => {
    if (outcome.kind !== "send") return Promise.resolve(BLOCKED);

    submitting.current = true;
    const id = view.ask.id;
    setReply({ kind: "pending" });

    return act(answerParams(view.ask, outcome.answers))
      .then(
        () => {
          setReply({ kind: "sent", id });

          return { kind: "sent" } as const;
        },
        (cause: unknown) => {
          setReply({
            kind: "failed",
            id,
            message:
              cause instanceof Error
                ? cause.message
                : outcome.answers === null
                  ? "Couldn't dismiss question."
                  : "Couldn't send answers.",
          });

          return { kind: "failed" } as const;
        },
      )
      .finally(() => {
        submitting.current = false;
      });
  };

  return {
    record: view.ask,
    questions: view.questions,
    ownWords: (view.ask.questions ?? []).length > 0 || (view.ask.actions ?? []).length === 0,
    field: view.field,
    current: view.draft.current,
    total: view.draft.fields.length,
    last: view.last,
    document: view.document,
    pending: view.pending,
    settled: view.settled,
    error: view.error,
    answered: view.answered,
    sendWaits: view.sendWaits,
    isSelected: (label) => view.chosen.includes(label),
    select: (label) => {
      if (!submitting.current) step({ kind: "select", label });
    },
    changeDocument: (document) => {
      step({ kind: "document", document });
    },
    jump: (index) => {
      if (!submitting.current) step({ kind: "jump", index });
    },
    advance: async (document) => {
      if (submitting.current) return BLOCKED;

      const outcome = step({ kind: "advance", document });

      return outcome.kind === "next" ? { kind: "next" } : sendReply(outcome);
    },
    dismiss: async () => {
      if (submitting.current) return BLOCKED;

      return sendReply(step({ kind: "dismiss" }));
    },
  };
}
