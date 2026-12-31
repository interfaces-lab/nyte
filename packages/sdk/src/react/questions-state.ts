import type { ActivityRecord, Params } from "../server/client.ts";
import { useRef, useState } from "react";
import type { ComposerDocumentState } from "../view/composer-document.ts";
import { dockView, stepDock } from "../view/question-dock.ts";
import type {
  DockEvent,
  DockLeave,
  DockOutcome,
  QuestionAnswers,
  QuestionInfo,
  ReplyState,
  RequestDraft,
} from "../view/question-dock.ts";

const DISMISS_ACTION_IDS = new Set(["dismiss", "skip", "cancel", "decline", "deny"]);

export function answerParams(
  record: ActivityRecord,
  answers: QuestionAnswers | null,
): Params<"activity.act"> {
  const actions = record.actions ?? [];

  if (answers === null) {
    const dismiss =
      actions.find((action) => action.id === "dismiss") ??
      actions.find((action) => DISMISS_ACTION_IDS.has(action.id.toLowerCase()));

    return dismiss === undefined
      ? { id: record.id, dismiss: true }
      : { id: record.id, action: dismiss.id };
  }

  if ((record.questions ?? []).length > 0) {
    return {
      id: record.id,
      answers: answers.map((field) => (field.length === 0 ? [""] : [...field])),
    };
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

/** One ask's questions, a step at a time, with each question's choices and typed answer. */
export interface QuestionDock {
  readonly record: ActivityRecord;
  readonly questions: readonly QuestionInfo[];
  readonly ownWords: boolean;
  readonly field: QuestionInfo;
  readonly current: number;
  readonly total: number;
  readonly last: boolean;
  readonly document: ComposerDocumentState;
  readonly ownChosen: boolean;
  readonly pending: boolean;
  readonly settled: boolean;
  readonly error: string | undefined;
  readonly answered: readonly boolean[];
  readonly sendWaits: string | undefined;
  readonly leave: DockLeave;
  readonly isSelected: (label: string) => boolean;
  readonly select: (label: string) => void;
  readonly selectOwn: () => void;
  readonly changeDocument: (document: ComposerDocumentState) => void;
  readonly jump: (index: number) => void;
  readonly advance: () => Promise<QuestionOutcome>;
  readonly sendAnswered: () => Promise<Exclude<QuestionOutcome, { readonly kind: "next" }>>;
  readonly dismiss: () => Promise<Exclude<QuestionOutcome, { readonly kind: "next" }>>;
}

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
    ownChosen: view.ownChosen,
    pending: view.pending,
    settled: view.settled,
    error: view.error,
    answered: view.answered,
    sendWaits: view.sendWaits,
    leave: view.leave,
    isSelected: (label) => view.chosen.includes(label),
    select: (label) => {
      if (!submitting.current) step({ kind: "select", label });
    },
    selectOwn: () => {
      if (!submitting.current) step({ kind: "select-own" });
    },
    changeDocument: (document) => {
      step({ kind: "document", document });
    },
    jump: (index) => {
      if (!submitting.current) step({ kind: "jump", index });
    },
    advance: async () => {
      if (submitting.current) return BLOCKED;

      const outcome = step({ kind: "advance" });

      return outcome.kind === "next" ? { kind: "next" } : sendReply(outcome);
    },
    sendAnswered: async () => {
      if (submitting.current) return BLOCKED;

      return sendReply(step({ kind: "send-answered" }));
    },
    dismiss: async () => {
      if (submitting.current) return BLOCKED;

      return sendReply(step({ kind: "dismiss" }));
    },
  };
}
