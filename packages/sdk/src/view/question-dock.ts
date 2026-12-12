import type { ActivityOption, ActivityRecord } from "../server/client.ts";
import { sameComposerDocument } from "./composer-document.ts";
import type { ComposerDocumentState } from "./composer-document.ts";

/** One question an activity record asks; see {@linkcode questionFields}. */
export interface QuestionInfo {
  readonly header: string;
  readonly question: string;
  readonly options: readonly ActivityOption[];
  readonly multiple: boolean;
}

/** One list of answers per question, in order; `null` dismisses the question. */
export type QuestionAnswers = readonly (readonly string[])[];

/**
 * The questions a record asks. A record without typed questions asks one, its actions as the
 * options.
 */
export function questionFields(record: ActivityRecord): readonly QuestionInfo[] {
  const header = record.title?.trim() || "Question";
  const typed = record.questions ?? [];

  return typed.length > 0
    ? typed.map((field) => ({
        header: field.header ?? header,
        question: field.question,
        options: field.options ?? [],
        multiple: field.multiple === true,
      }))
    : [
        {
          header,
          question: record.msg?.trim() || header,
          options: (record.actions ?? []).map((action) => ({ label: action.label })),
          multiple: false,
        },
      ];
}

type FieldDraft =
  | {
      readonly kind: "single";
      readonly selection:
        | { readonly kind: "empty" }
        | { readonly kind: "option"; readonly label: string }
        | { readonly kind: "custom" };
      readonly document: ComposerDocumentState;
    }
  | {
      readonly kind: "multiple";
      readonly options: readonly string[];
      readonly document: ComposerDocumentState;
    };

/** The owner's answers so far to one record's questions. */
export interface RequestDraft {
  readonly id: string;
  readonly current: number;
  readonly fields: readonly FieldDraft[];
}

/** Where sending the owner's answers is: not sent, sending, sent or failed. */
export type ReplyState =
  | { readonly kind: "idle" }
  | { readonly kind: "pending" }
  | { readonly kind: "sent"; readonly id: string }
  | { readonly kind: "failed"; readonly id: string; readonly message: string };

interface DockView {
  readonly asks: readonly ActivityRecord[];
  readonly ask: ActivityRecord;
  readonly questions: readonly QuestionInfo[];
  readonly draft: RequestDraft;
  readonly field: QuestionInfo;
  readonly selected: FieldDraft;
  readonly document: ComposerDocumentState;
  readonly customVisible: boolean;
  readonly chosen: readonly string[];
  readonly last: boolean;
  readonly pending: boolean;
  readonly settled: boolean;
  readonly blocked: boolean;
  readonly error: string | undefined;
  readonly answered: readonly boolean[];
  readonly sendWaits: string | undefined;
}

/** What the owner does in the question dock, for {@linkcode stepDock}. */
export type DockEvent =
  | { readonly kind: "select"; readonly label: string }
  | { readonly kind: "document"; readonly document: ComposerDocumentState }
  | { readonly kind: "jump"; readonly index: number }
  | { readonly kind: "advance"; readonly document: ComposerDocumentState | undefined }
  | { readonly kind: "dismiss" };

/** What a {@linkcode DockEvent} leads to, such as sending the answers. */
export type DockOutcome =
  | { readonly kind: "none" }
  | { readonly kind: "blocked" }
  | { readonly kind: "kept" }
  | { readonly kind: "next" }
  | { readonly kind: "send"; readonly answers: QuestionAnswers | null };

interface DockStep {
  readonly drafts: readonly RequestDraft[];
  readonly outcome: DockOutcome;
}

const EMPTY_DOCUMENT: ComposerDocumentState = { text: "", selectionStart: 0, selectionEnd: 0 };

/** What the question dock shows for the first record waiting, or `undefined` when none waits. */
export function dockView(
  asks: readonly ActivityRecord[],
  drafts: readonly RequestDraft[],
  reply: ReplyState,
): DockView | undefined {
  const recent = drafts.findLast((draft) => asks.some((ask) => draftFor(draft, ask)));

  const ask =
    asks.find((candidate) => recent !== undefined && draftFor(recent, candidate)) ?? asks[0];

  if (ask === undefined) return undefined;

  const questions = questionFields(ask);
  const draft =
    recent !== undefined && draftFor(recent, ask)
      ? recent
      : {
          id: ask.id,
          current: 0,
          fields: questions.map((field): FieldDraft =>
            field.multiple
              ? { kind: "multiple", options: [], document: EMPTY_DOCUMENT }
              : { kind: "single", selection: { kind: "empty" }, document: EMPTY_DOCUMENT },
          ),
        };

  const field = questions[draft.current];
  const selected = draft.fields[draft.current];

  if (field === undefined || selected === undefined) return undefined;

  const settled = reply.kind === "sent" && reply.id === ask.id;

  const pending = reply.kind === "pending";
  const customVisible = selected.kind === "multiple" || selected.selection.kind === "custom";

  return {
    asks,
    ask,
    questions,
    draft,
    field,
    selected,
    document: customVisible ? selected.document : EMPTY_DOCUMENT,
    customVisible,
    chosen: chosenLabels(selected),
    last: draft.current === draft.fields.length - 1,
    pending,
    settled,
    blocked: pending || settled,
    error: reply.kind === "failed" && reply.id === ask.id ? reply.message : undefined,
    answered: draft.fields.map((value) => fieldAnswers(value).length > 0),
    sendWaits: draft.current === draft.fields.length - 1 ? answersWait(draft.fields) : undefined,
  };
}

function answersWait(fields: readonly FieldDraft[]): string | undefined {
  if (fields.every((field) => fieldAnswers(field).length > 0)) return undefined;

  return fields.length === 1
    ? "Choose or type an answer first."
    : "Choose or type an answer to every question first.";
}

/** Steps the question dock by one {@linkcode DockEvent}. */
export function stepDock(
  view: DockView,
  drafts: readonly RequestDraft[],
  event: DockEvent,
): DockStep {
  const draft = view.draft;
  const selected = view.selected;

  if (view.blocked) return { drafts, outcome: { kind: "blocked" } };

  switch (event.kind) {
    case "select":
      return keep(
        view,
        drafts,
        withField(
          draft,
          selected.kind === "multiple"
            ? {
                ...selected,
                options: selected.options.includes(event.label)
                  ? selected.options.filter((value) => value !== event.label)
                  : [...selected.options, event.label],
              }
            : { ...selected, selection: { kind: "option", label: event.label } },
        ),
      );
    case "document":
      if (sameComposerDocument(event.document, view.document)) return none(drafts);

      if (!view.customVisible && event.document.text === view.document.text) return none(drafts);

      return keep(view, drafts, withField(draft, customDraft(selected, event.document)));
    case "jump":
      return draft.fields[event.index] === undefined
        ? none(drafts)
        : keep(view, drafts, { ...draft, current: event.index });
    case "advance": {
      const typed = event.document;

      const fields =
        typed === undefined || typed.text === view.document.text
          ? draft.fields
          : withField(draft, customDraft(selected, typed)).fields;

      if (!view.last) {
        return {
          drafts: saveDraft(view, drafts, { ...draft, fields, current: draft.current + 1 }),
          outcome: { kind: "next" },
        };
      }

      return {
        drafts: saveDraft(view, drafts, { ...draft, fields }),
        outcome:
          answersWait(fields) === undefined
            ? { kind: "send", answers: fields.map(fieldAnswers) }
            : { kind: "blocked" },
      };
    }

    case "dismiss":
      return { drafts, outcome: { kind: "send", answers: null } };
    default: {
      const exhaustive: never = event;

      return exhaustive;
    }
  }
}

function fieldAnswers(field: FieldDraft): string[] {
  const custom = field.document.text.trim();

  if (field.kind === "multiple") {
    return Array.from(
      new Set([...field.options.map((label) => label.trim()), ...(custom !== "" ? [custom] : [])]),
    );
  }

  switch (field.selection.kind) {
    case "empty":
      return [];
    case "option":
      return [field.selection.label];
    case "custom":
      return custom === "" ? [] : [custom];
    default: {
      const exhaustive: never = field.selection;

      return exhaustive;
    }
  }
}

function draftFor(draft: RequestDraft, ask: ActivityRecord): boolean {
  return ask.id === draft.id;
}

function chosenLabels(field: FieldDraft): readonly string[] {
  if (field.kind === "multiple") return field.options;

  return field.selection.kind === "option" ? [field.selection.label] : [];
}

function customDraft(selected: FieldDraft, document: ComposerDocumentState): FieldDraft {
  return selected.kind === "multiple"
    ? { ...selected, document }
    : { ...selected, document, selection: { kind: "custom" } };
}

function withField(draft: RequestDraft, next: FieldDraft): RequestDraft {
  return {
    ...draft,
    fields: draft.fields.map((value, index) => (index === draft.current ? next : value)),
  };
}

function saveDraft(
  view: DockView,
  drafts: readonly RequestDraft[],
  next: RequestDraft,
): readonly RequestDraft[] {
  return [
    ...drafts.filter(
      (draft) => draft.id !== next.id && view.asks.some((ask) => draftFor(draft, ask)),
    ),
    next,
  ];
}

function keep(view: DockView, drafts: readonly RequestDraft[], next: RequestDraft): DockStep {
  return { drafts: saveDraft(view, drafts, next), outcome: { kind: "kept" } };
}

function none(drafts: readonly RequestDraft[]): DockStep {
  return { drafts, outcome: { kind: "none" } };
}
