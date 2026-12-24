import type { Connection } from "../connect/index.ts";
import type { IdChat, StoreFile, StoreItem } from "../server/client.ts";
import type { ComposerAttachment } from "./composer-attachment.ts";
import type { ComposerDocumentState } from "./composer-document.ts";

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

export async function wholeQueued(
  connection: Connection,
  chat: IdChat,
  item: StoreItem,
): Promise<StoreItem | undefined> {
  if (item.clipped === undefined) return item;
  const { inbox } = await connection.call(
    "chats.read",
    { chat, full_inbox: true },
    { waits: false },
  );

  return inbox.find((waiting) => waiting.id === item.id);
}

export async function steerQueued(
  connection: Connection,
  chat: IdChat,
  item: StoreItem,
  held: boolean,
): Promise<boolean> {
  if (held && item.delivery === "steer") {
    await connection.call("inbox.deliver", { chat });

    return true;
  }
  const whole = await wholeQueued(connection, chat, item);

  if (whole === undefined) return false;
  await connection.call("inbox.edit", {
    chat,
    item: item.id,
    text: whole.text,
    files: (whole.files ?? []).map((file) => ({ path: file.path })),
    delivery: "steer",
  });
  if (held) await connection.call("inbox.deliver", { chat });

  return true;
}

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
    case "unsent": {
      const typed = draft.composer.document;

      if (typed.text === "" && draft.composer.attachments.length === 0) {
        return { ...draft, composer: event.view };
      }
      const text = [event.view.document.text, typed.text]
        .filter((part) => part !== "")
        .join("\n\n");

      return {
        ...draft,
        composer: {
          document:
            text === typed.text
              ? typed
              : { text, selectionStart: text.length, selectionEnd: text.length },
          attachments: [...event.view.attachments, ...draft.composer.attachments],
        },
      };
    }
    default: {
      const _exhaustive: never = event;

      return _exhaustive;
    }
  }
}
