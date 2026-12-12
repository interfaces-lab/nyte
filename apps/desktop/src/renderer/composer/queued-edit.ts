import type { StoreFile, StoreItem } from "@nyte-ai/sdk/server";
import type { ComposerAttachment } from "./composer.tsx";
import type { ComposerDocumentState } from "./draft-document.ts";

/**
 * Adapted from the old `composer-session.ts` edit target and `composer-draft.ts`: the chat's
 * composer holds its own draft and, while a queued message is open for editing, that message's
 * view in its place. The new server has no hold on a queued message, so an edit that loses its
 * message (it landed, or was removed) hears so from the inbox or from `inbox.edit` refusing.
 */
export interface ComposerView {
  readonly document: ComposerDocumentState;
  readonly attachments: readonly ComposerAttachment[];
}

export interface QueuedEdit {
  readonly item: StoreItem;
  readonly view: ComposerView;
  readonly kept: readonly StoreFile[];
  readonly saving: boolean;
}

export interface ComposerDraft {
  readonly composer: ComposerView;
  readonly edit: QueuedEdit | undefined;
}

export type ComposerDraftEvent =
  | { readonly kind: "typed"; readonly document: ComposerDocumentState }
  | { readonly kind: "attached"; readonly attachments: readonly ComposerAttachment[] }
  | { readonly kind: "detached"; readonly id: string }
  | { readonly kind: "removed-kept"; readonly file: StoreFile }
  | { readonly kind: "edit"; readonly item: StoreItem }
  | { readonly kind: "edit-cancelled" }
  | { readonly kind: "save" }
  | { readonly kind: "saved" }
  | { readonly kind: "refused" }
  | { readonly kind: "lost" }
  | { readonly kind: "closed" }
  | { readonly kind: "sent" }
  | { readonly kind: "unsent"; readonly view: ComposerView };

export const EDIT_ENDED_NOTICES = {
  sent: "That message was already sent.",
  missing: "That message is no longer queued.",
} as const;

export function textView(text: string): ComposerView {
  return {
    document: { text, selectionStart: text.length, selectionEnd: text.length },
    attachments: [],
  };
}

export const EMPTY_DRAFT: ComposerDraft = { composer: textView(""), edit: undefined };

export function shownView(draft: ComposerDraft): ComposerView {
  return draft.edit?.view ?? draft.composer;
}

function updateShown(draft: ComposerDraft, update: (view: ComposerView) => ComposerView) {
  return draft.edit === undefined
    ? { ...draft, composer: update(draft.composer) }
    : { ...draft, edit: { ...draft.edit, view: update(draft.edit.view) } };
}

export function persistedDraft(draft: ComposerDraft): ComposerView {
  const edit = draft.edit;

  if (
    edit === undefined ||
    (edit.view.document.text === edit.item.text &&
      edit.view.attachments.length === 0 &&
      edit.kept.length === (edit.item.files ?? []).length)
  ) {
    return draft.composer;
  }
  const held = draft.composer.document.text;
  const text = held === "" ? edit.view.document.text : `${held}\n\n${edit.view.document.text}`;

  return {
    document: { text, selectionStart: text.length, selectionEnd: text.length },
    attachments: [...draft.composer.attachments, ...edit.view.attachments],
  };
}

export function nextDraft(draft: ComposerDraft, event: ComposerDraftEvent): ComposerDraft {
  switch (event.kind) {
    case "typed":
      return updateShown(draft, (view) => ({ ...view, document: event.document }));
    case "attached":
      return updateShown(draft, (view) => ({
        ...view,
        attachments: [...view.attachments, ...event.attachments],
      }));
    case "detached":
      return updateShown(draft, (view) => ({
        ...view,
        attachments: view.attachments.filter((attachment) => attachment.id !== event.id),
      }));
    case "removed-kept":
      return draft.edit === undefined
        ? draft
        : {
            ...draft,
            edit: { ...draft.edit, kept: draft.edit.kept.filter((file) => file !== event.file) },
          };
    case "edit":
      return draft.edit === undefined
        ? {
            ...draft,
            edit: {
              item: event.item,
              view: textView(event.item.text),
              kept: event.item.files ?? [],
              saving: false,
            },
          }
        : draft;
    case "edit-cancelled":
    case "saved":
      return { ...draft, edit: undefined };
    case "save":
      return draft.edit === undefined ? draft : { ...draft, edit: { ...draft.edit, saving: true } };
    case "refused":
      return draft.edit === undefined
        ? draft
        : { ...draft, edit: { ...draft.edit, saving: false } };
    case "lost":
      return { composer: persistedDraft(draft), edit: undefined };
    case "closed":
      return draft.edit === undefined || draft.edit.saving
        ? draft
        : { composer: persistedDraft(draft), edit: undefined };
    case "sent":
      return { ...draft, composer: textView("") };
    case "unsent":
      return draft.composer.document.text === "" && draft.composer.attachments.length === 0
        ? { ...draft, composer: event.view }
        : {
            ...draft,
            composer: {
              ...draft.composer,
              attachments: [...event.view.attachments, ...draft.composer.attachments],
            },
          };
    default: {
      const _exhaustive: never = event;

      return _exhaustive;
    }
  }
}
