import type { IdChat, IdEntry, StoreItem } from "@nyte-ai/sdk/server";
import type { ComposerDocumentState } from "./composer-document.ts";

export interface ImageContent {
  readonly type: "image";
  readonly data: string;
  readonly mimeType: string;
}

export interface ComposerImageAttachment {
  readonly id: string;
  readonly name: string;
  readonly content: ImageContent;
}

export interface ComposerViewState {
  readonly draft: string;
  readonly attachments: readonly ComposerImageAttachment[];
  readonly selectionStart: number;
  readonly selectionEnd: number;
}

export const EMPTY_COMPOSER_VIEW: ComposerViewState = {
  draft: "",
  attachments: [],
  selectionStart: 0,
  selectionEnd: 0,
};

export interface Restore {
  readonly text: string;
  readonly attachments: readonly ComposerImageAttachment[];
}

export interface Sending extends Restore {
  readonly receipt: IdEntry;
}

export const NO_SENDING: readonly Sending[] = [];

export interface ComposerNotice {
  readonly kind: "status" | "command" | "error";
  readonly message: string;
  readonly restore: Restore | null;
}

export function errorNotice(message: string): ComposerNotice {
  return { kind: "error", message, restore: null };
}

export type SendEnd =
  | { readonly kind: "sent"; readonly note: string | undefined }
  | { readonly kind: "unsent" }
  | { readonly kind: "removed" }
  | { readonly kind: "refused"; readonly message: string };

export interface QueuedEdit {
  readonly item: StoreItem;
  readonly view: ComposerViewState;
}

export interface SessionDraft {
  readonly composer: ComposerViewState;
  readonly edit: QueuedEdit | null;
  readonly notice: ComposerNotice | null;
  readonly sending: readonly Sending[];
  readonly omitted: number;
}

export function emptySessionDraft(initialText = ""): SessionDraft {
  return {
    composer: textView(initialText),
    edit: null,
    notice: null,
    sending: NO_SENDING,
    omitted: 0,
  };
}

export function restorable(draft: SessionDraft): ComposerNotice | null {
  const notice = draft.notice;

  return notice === null || notice.restore === null ? null : notice;
}

export function unsentNotice(
  notice: ComposerNotice | null,
  unsent: readonly Restore[],
): ComposerNotice | null {
  if (unsent.length === 0) return notice;
  const restore = notice?.restore ?? null;
  const restored = joinedRestore(restore === null ? unsent : [restore, ...unsent]);

  if (notice === null || restore === null) {
    return {
      kind: "error",
      message: "Nyte closed before this message was sent.",
      restore: restored,
    };
  }

  return { ...notice, restore: restored };
}

function joinedRestore(restores: readonly Restore[]): Restore {
  return {
    text: restores.map((restore) => restore.text).join("\n"),
    attachments: restores.flatMap((restore) => restore.attachments),
  };
}

export function omittedMessage(count: number): string {
  return count === 1
    ? "An image was too large to keep with the draft. Attach it again."
    : `${String(count)} images were too large to keep with the draft. Attach them again.`;
}

export function shownNotice(draft: SessionDraft): ComposerNotice | null {
  const notice = draft.notice;

  if (draft.omitted === 0) return notice;
  const omission = omittedMessage(draft.omitted);

  if (notice === null) return { kind: "status", message: omission, restore: null };

  return { ...notice, message: `${notice.message} ${omission}` };
}

export function omissionShown(draft: SessionDraft): SessionDraft {
  return draft.omitted === 0 ? draft : { ...draft, omitted: 0 };
}

export function textView(
  text: string,
  attachments: readonly ComposerImageAttachment[] = [],
): ComposerViewState {
  return { draft: text, attachments, selectionStart: text.length, selectionEnd: text.length };
}

export function handedOff(draft: SessionDraft, receipt: IdEntry): SessionDraft {
  const sending = draft.sending.filter((sent) => sent.receipt !== receipt);

  return sending.length === draft.sending.length ? draft : { ...draft, sending };
}

export function shownDraft(draft: SessionDraft): ComposerViewState {
  return draft.edit?.view ?? draft.composer;
}

export function persistedDraft(draft: SessionDraft): ComposerViewState {
  const edit = draft.edit;

  if (
    edit === null ||
    (edit.view.draft === edit.item.text && edit.view.attachments.length === 0)
  ) {
    return draft.composer;
  }

  return draftWith(draft.composer, { text: edit.view.draft, attachments: edit.view.attachments });
}

export function updateShown(
  draft: SessionDraft,
  update: (view: ComposerViewState) => ComposerViewState,
): SessionDraft {
  if (draft.edit === null) return { ...draft, composer: update(draft.composer) };

  return { ...draft, edit: { ...draft.edit, view: update(draft.edit.view) } };
}

export function typedDraft(draft: SessionDraft, document: ComposerDocumentState): SessionDraft {
  const typed = updateShown(draft, (view) => ({
    ...view,
    draft: document.text,
    selectionStart: document.selectionStart,
    selectionEnd: document.selectionEnd,
  }));

  if (document.text === shownDraft(draft).draft || draft.notice?.kind === "error") return typed;

  return { ...typed, notice: null };
}

export function openedEdit(draft: SessionDraft, item: StoreItem): SessionDraft {
  return {
    ...draft,
    edit: { item, view: textView(item.text) },
    notice: null,
  };
}

export function lostEdit(draft: SessionDraft): SessionDraft {
  if (draft.edit === null) return draft;

  return { ...draft, composer: persistedDraft(draft), edit: null };
}

export function foldEdit(draft: SessionDraft, edit: "folded" | "kept"): SessionDraft {
  if (draft.edit === null && draft.notice === null) return draft;
  const notice = restorable(draft);

  if (edit === "kept") return notice === draft.notice ? draft : { ...draft, notice };

  return { ...draft, composer: persistedDraft(draft), edit: null, notice };
}

export function leftDraft(
  draft: SessionDraft,
  sent: ComposerDocumentState,
  attachments: readonly ComposerImageAttachment[],
  receipt: IdEntry,
): SessionDraft {
  const composer = draft.composer;
  const kept = composer.attachments.filter((attachment) => !attachments.includes(attachment));

  return {
    ...draft,
    composer:
      composer.draft === sent.text ? textView("", kept) : { ...composer, attachments: kept },
    sending: [...draft.sending, { receipt, text: sent.text, attachments }],
  };
}

export function keptSending(draft: SessionDraft, sent: Sending): SessionDraft {
  if (draft.sending.some((kept) => kept.receipt === sent.receipt)) return draft;

  return { ...draft, sending: [...draft.sending, sent] };
}

function refusedDraft(draft: SessionDraft, message: string, sent: Restore): SessionDraft {
  const offered = draft.notice?.restore ?? null;

  if (draft.composer.draft !== "") {
    return {
      ...draft,
      notice: {
        kind: "error",
        message,
        restore: offered === null ? sent : joinedRestore([offered, sent]),
      },
    };
  }

  return {
    ...draft,
    composer: draftWith(draft.composer, sent),
    notice: { kind: "error", message, restore: offered },
  };
}

export function endedDraft(draft: SessionDraft, end: SendEnd, sent: Restore): SessionDraft {
  return end.kind === "refused" ? refusedDraft(draft, end.message, sent) : draft;
}

export function errorText(cause: unknown): string {
  if (cause instanceof Error && cause.message.length > 0) return cause.message;

  return typeof cause === "string" && cause.length > 0 ? cause : "Unknown error";
}

export function refusalMessage(cause: unknown): string {
  return `Couldn't send the message: ${errorText(cause)}`;
}

export function restoredDraft(draft: SessionDraft): SessionDraft {
  const notice = draft.notice;

  if (notice === null || notice.restore === null) return draft;

  return {
    ...draft,
    composer: draftWith(draft.composer, notice.restore),
    notice: { ...notice, restore: null },
  };
}

function draftWith(view: ComposerViewState, front: Restore): ComposerViewState {
  return textView(view.draft === "" ? front.text : `${front.text}\n${view.draft}`, [
    ...front.attachments,
    ...view.attachments,
  ]);
}

const DRAFT_STORAGE_PREFIX = "nyte:draft:v1:";

function draftKey(chatId: IdChat | undefined): string {
  return `${DRAFT_STORAGE_PREFIX}${chatId ?? "new"}`;
}

export function loadSavedDraft(chatId: IdChat | undefined): string {
  if (typeof window === "undefined" || window.localStorage === undefined) return "";

  try {
    return window.localStorage.getItem(draftKey(chatId)) ?? "";
  } catch {
    return "";
  }
}

export function saveChatDraft(chatId: IdChat | undefined, text: string): void {
  if (typeof window === "undefined" || window.localStorage === undefined) return;

  try {
    const key = draftKey(chatId);

    if (text.length === 0) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, text);
  } catch {
    void 0;
  }
}
