import { createContext, useRef, useState } from "react";
import type { ActivityRecord, IdChat } from "@nyte-ai/sdk/server";
import type { ActivityActInput, ActivityOrigin } from "./approval-tray.tsx";
import { dockView, parseQuestionRecord, stepDock } from "./question-dock.ts";
import type {
  ComposerDocumentState,
  DockEvent,
  DockOutcome,
  OpenQuestion,
  QuestionAnswers,
  QuestionField,
  Reply,
  RequestDraft,
} from "./question-dock.ts";

const BLOCKED = { kind: "blocked" } as const;
const DISMISS_ACTION_IDS = new Set(["skip", "dismiss", "cancel", "decline", "deny"]);

export type QuestionOutcome =
  | { readonly kind: "blocked" }
  | { readonly kind: "next" }
  | { readonly kind: "sent" }
  | { readonly kind: "failed" };

export interface QuestionDock {
  readonly request: OpenQuestion;
  readonly field: QuestionField;
  readonly origin: ActivityOrigin | undefined;
  readonly current: number;
  readonly total: number;
  readonly last: boolean;
  readonly document: ComposerDocumentState;
  readonly pending: boolean;
  readonly settled: boolean;
  readonly error: string | undefined;
  readonly answered: readonly boolean[];
  readonly isSelected: (label: string) => boolean;
  readonly select: (label: string) => void;
  readonly changeDocument: (document: ComposerDocumentState) => void;
  readonly jump: (index: number) => void;
  readonly advance: (document?: ComposerDocumentState) => Promise<QuestionOutcome>;
  readonly dismiss: () => Promise<Exclude<QuestionOutcome, { readonly kind: "next" }>>;
}

export const QuestionDockContext = createContext<QuestionDock | undefined>(undefined);

export function resolveQuestionActPayload(
  request: OpenQuestion,
  answers: QuestionAnswers | null,
): ActivityActInput | undefined {
  if (answers === null) {
    if (request.actions.length > 0) {
      const dismissAction = request.actions.find((action) =>
        DISMISS_ACTION_IDS.has(action.id.toLowerCase()),
      );

      if (dismissAction !== undefined) return { id: request.id, action: dismissAction.id };

      return undefined;
    }

    return { id: request.id, text: JSON.stringify({ dismissed: true }) };
  }

  if (request.actions.length > 0) {
    const firstChoice = answers[0]?.[0];

    if (firstChoice !== undefined) {
      const matched = request.actions.find(
        (action) => action.label === firstChoice || action.id === firstChoice,
      );

      if (matched !== undefined) return { id: request.id, action: matched.id };
    }

    const fallback = request.actions[0];

    return fallback === undefined ? undefined : { id: request.id, action: fallback.id };
  }

  if (request.structured || request.questions.length > 1) {
    return { id: request.id, text: JSON.stringify({ answers }) };
  }

  const flat = answers[0]?.join(", ").trim() ?? "";

  if (flat === "") return undefined;

  return { id: request.id, text: flat };
}

function errorText(cause: unknown): string {
  if (cause instanceof Error && cause.message.length > 0) return cause.message;

  return typeof cause === "string" && cause.length > 0 ? cause : "Couldn't send answer.";
}

export function useQuestionDock({
  records,
  resolveOrigin,
  onAct,
}: {
  readonly records: readonly ActivityRecord[];
  readonly resolveOrigin?: (chatId: IdChat | undefined) => ActivityOrigin | undefined;
  readonly onAct: (input: ActivityActInput) => Promise<void>;
}): QuestionDock | undefined {
  const requests = records
    .filter((record) => record.state === "blocked" && record.kind === "question")
    .map((record) => parseQuestionRecord(record, resolveOrigin?.(record.chat)));

  const [stored, setStored] = useState<readonly RequestDraft[]>([]);
  const [reply, setReply] = useState<Reply>({ kind: "idle" });
  const submitting = useRef(false);

  const view = dockView(requests, stored, reply);

  if (view === undefined) return undefined;

  const step = (event: DockEvent): DockOutcome => {
    const next = stepDock(view, stored, event);

    if (next.drafts !== stored) setStored((current) => stepDock(view, current, event).drafts);

    return next.outcome;
  };

  const sendReply = async (
    outcome: DockOutcome,
  ): Promise<Exclude<QuestionOutcome, { readonly kind: "next" }>> => {
    if (outcome.kind !== "send") return BLOCKED;
    const payload = resolveQuestionActPayload(view.request, outcome.answers);

    if (payload === undefined) return BLOCKED;

    submitting.current = true;
    setReply({ kind: "pending" });

    let result: Exclude<QuestionOutcome, { readonly kind: "next" }>;

    try {
      await onAct(payload);
      setReply({ kind: "sent", id: view.request.id });
      result = { kind: "sent" };
    } catch (cause: unknown) {
      setReply({ kind: "failed", id: view.request.id, message: errorText(cause) });
      result = { kind: "failed" };
    }

    submitting.current = false;

    return result;
  };

  return {
    request: view.request,
    field: view.field,
    origin: view.request.origin,
    current: view.draft.current,
    total: view.draft.fields.length,
    last: view.last,
    document: view.document,
    pending: view.pending,
    settled: view.settled,
    error: view.error,
    answered: view.answered,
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
