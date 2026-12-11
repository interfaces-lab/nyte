import type { ActivityAction, ActivityRecord, IdChat } from "@nyte-ai/sdk/server";
import type { ActivityOrigin } from "./approval-tray.tsx";

export interface ComposerDocumentState {
  readonly text: string;
  readonly selectionStart: number;
  readonly selectionEnd: number;
}

export function sameComposerDocument(
  left: ComposerDocumentState,
  right: ComposerDocumentState,
): boolean {
  return (
    left.text === right.text &&
    left.selectionStart === right.selectionStart &&
    left.selectionEnd === right.selectionEnd
  );
}

export interface QuestionOption {
  readonly label: string;
  readonly description: string;
}

export interface QuestionField {
  readonly header: string;
  readonly question: string;
  readonly options: readonly QuestionOption[];
  readonly multiple?: boolean;
}

export type QuestionAnswers = readonly (readonly string[])[];

export interface OpenQuestion {
  readonly id: string;
  readonly chatId: IdChat | undefined;
  readonly questions: readonly QuestionField[];
  readonly late: boolean;
  readonly structured: boolean;
  readonly typedAnswers?: boolean;
  readonly actions: readonly ActivityAction[];
  readonly origin?: ActivityOrigin;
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

export interface RequestDraft {
  readonly id: string;
  readonly current: number;
  readonly fields: readonly FieldDraft[];
}

export type Reply =
  | { readonly kind: "idle" }
  | { readonly kind: "pending" }
  | { readonly kind: "sent"; readonly id: string }
  | { readonly kind: "failed"; readonly id: string; readonly message: string };

export interface DockView {
  readonly requests: readonly OpenQuestion[];
  readonly request: OpenQuestion;
  readonly draft: RequestDraft;
  readonly field: QuestionField;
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
}

export type DockEvent =
  | { readonly kind: "select"; readonly label: string }
  | { readonly kind: "document"; readonly document: ComposerDocumentState }
  | { readonly kind: "jump"; readonly index: number }
  | { readonly kind: "advance"; readonly document: ComposerDocumentState | undefined }
  | { readonly kind: "dismiss" };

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

export const EMPTY_DOCUMENT: ComposerDocumentState = {
  text: "",
  selectionStart: 0,
  selectionEnd: 0,
};

function parseOption(value: unknown): QuestionOption | undefined {
  if (typeof value === "string" && value.trim() !== "") {
    return { label: value, description: "" };
  }
  if (typeof value !== "object" || value === null) return undefined;
  const label = "label" in value && typeof value.label === "string" ? value.label : undefined;
  if (label === undefined || label.trim() === "") return undefined;
  const description =
    "description" in value && typeof value.description === "string" ? value.description : "";

  return { label, description };
}

function parseField(
  value: unknown,
  index: number,
  fallbackHeader: string,
): QuestionField | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const question =
    "question" in value && typeof value.question === "string" ? value.question.trim() : "";
  if (question === "") return undefined;
  const header =
    "header" in value && typeof value.header === "string" && value.header.trim() !== ""
      ? value.header.trim()
      : fallbackHeader || `Question ${String(index + 1)}`;
  const rawOptions = "options" in value && Array.isArray(value.options) ? value.options : [];
  const options = rawOptions.flatMap((entry) => {
    const parsed = parseOption(entry);

    return parsed === undefined ? [] : [parsed];
  });
  const multiple = "multiple" in value && value.multiple === true;

  return { header, question, options, ...(multiple ? { multiple: true } : {}) };
}

function parseStructuredQuestions(
  msg: string | undefined,
  fallbackHeader: string,
): { readonly questions: readonly QuestionField[]; readonly late: boolean } | undefined {
  const trimmed = msg?.trim();
  if (trimmed === undefined || (trimmed[0] !== "{" && trimmed[0] !== "[")) return undefined;

  try {
    const parsed: unknown = JSON.parse(trimmed);
    const list = Array.isArray(parsed)
      ? parsed
      : typeof parsed === "object" &&
          parsed !== null &&
          "questions" in parsed &&
          Array.isArray(parsed.questions)
        ? parsed.questions
        : undefined;

    if (list === undefined) return undefined;

    const questions = list.flatMap((entry, index) => {
      const field = parseField(entry, index, fallbackHeader);

      return field === undefined ? [] : [field];
    });

    if (questions.length === 0) return undefined;

    const late =
      typeof parsed === "object" && parsed !== null && "late" in parsed && parsed.late === true;

    return { questions, late };
  } catch {
    return undefined;
  }
}

export function parseQuestionRecord(record: ActivityRecord, origin?: ActivityOrigin): OpenQuestion {
  const actions = record.actions ?? [];
  const header = record.title?.trim() || "Question";
  if (record.questions?.length) {
    return {
      id: record.id,
      chatId: record.chat,
      questions: record.questions.map((field) => ({
        header: field.header ?? header,
        question: field.question,
        options: (field.options ?? []).map((option) => ({
          label: option.label,
          description: option.description ?? "",
        })),
        multiple: field.multiple,
      })),
      late: record.late === true,
      structured: true,
      typedAnswers: true,
      actions,
      ...(origin !== undefined ? { origin } : {}),
    };
  }
  const structured = parseStructuredQuestions(record.msg, header);

  if (structured !== undefined) {
    return {
      id: record.id,
      chatId: record.chat,
      questions: structured.questions,
      late: structured.late,
      structured: true,
      actions,
      ...(origin !== undefined ? { origin } : {}),
    };
  }

  const question = record.msg?.trim() || header;
  const options: readonly QuestionOption[] = actions.map((action) => ({
    label: action.label,
    description: "",
  }));

  return {
    id: record.id,
    chatId: record.chat,
    questions: [{ header, question, options }],
    late: false,
    structured: false,
    actions,
    ...(origin !== undefined ? { origin } : {}),
  };
}

export function dockView(
  requests: readonly OpenQuestion[],
  drafts: readonly RequestDraft[],
  reply: Reply,
): DockView | undefined {
  const recent = drafts.findLast((draft) => requests.some((request) => draft.id === request.id));
  const request =
    requests.find((candidate) => recent !== undefined && recent.id === candidate.id) ?? requests[0];

  if (request === undefined) return undefined;

  const draft =
    recent !== undefined && recent.id === request.id
      ? recent
      : {
          id: request.id,
          current: 0,
          fields: request.questions.map((field): FieldDraft =>
            field.multiple === true
              ? { kind: "multiple", options: [], document: EMPTY_DOCUMENT }
              : { kind: "single", selection: { kind: "empty" }, document: EMPTY_DOCUMENT },
          ),
        };

  const field = request.questions[draft.current];
  const selected = draft.fields[draft.current];

  if (field === undefined || selected === undefined) return undefined;

  const settled = reply.kind === "sent" && reply.id === request.id;
  const pending = reply.kind === "pending";
  const customVisible = selected.kind === "multiple" || selected.selection.kind === "custom";

  return {
    requests,
    request,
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
    error: reply.kind === "failed" && reply.id === request.id ? reply.message : undefined,
    answered: draft.fields.map((value) => fieldAnswers(value).length > 0),
  };
}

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
        outcome: { kind: "send", answers: fields.map(fieldAnswers) },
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
      (draft) => draft.id !== next.id && view.requests.some((request) => request.id === draft.id),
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
