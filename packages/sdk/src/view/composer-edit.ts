import type {
  ChatsAttachment,
  IdEntry,
  StoreDelivery,
  StoreFile,
  StoreItem,
} from "../server/client.ts";
import { EDIT_ENDED_NOTICES } from "./queued-edit.ts";

/**
 * A message a composer that keeps its draft as plain text edits in the draft's place: one waiting
 * in the chat's inbox, which `inbox.edit` changes, or one already sent, which `chats.edit` sends
 * again as a new branch. The desktop's own editors are `nextDraft` and `nextEdit`.
 */
export type EditedMessage =
  | { readonly kind: "queued"; readonly item: StoreItem }
  | {
      readonly kind: "sent";
      readonly entry: IdEntry;
      readonly text: string;
      readonly files: readonly StoreFile[];
    };

/** An {@linkcode EditedMessage} open in the composer: its text as typed and the files it keeps. */
export interface TextEdit {
  readonly message: EditedMessage;
  readonly text: string;
  readonly kept: readonly StoreFile[];
  readonly saving: boolean;
}

/** What saving a {@linkcode TextEdit} does, as {@linkcode editSave} decides it. */
export type EditSave =
  | { readonly kind: "busy" }
  | { readonly kind: "empty" }
  | {
      readonly kind: "queued";
      readonly item: IdEntry;
      readonly text: string;
      readonly files: readonly ChatsAttachment[];
    }
  | {
      readonly kind: "sent";
      readonly entry: IdEntry;
      readonly text: string;
      readonly files: readonly StoreFile[];
    };

function original(message: EditedMessage): {
  readonly text: string;
  readonly files: readonly StoreFile[];
} {
  return message.kind === "queued"
    ? { text: message.item.text, files: message.item.files ?? [] }
    : { text: message.text, files: message.files };
}

/** The entry an {@linkcode EditedMessage} names: the inbox item, or the sent message. */
export function editedEntry(message: EditedMessage): IdEntry {
  return message.kind === "queued" ? message.item.id : message.entry;
}

/** Opens a message for editing, with its text and every file it carries. */
export function beginTextEdit(message: EditedMessage): TextEdit {
  const { text, files } = original(message);

  return { message, text, kept: files, saving: false };
}

/** Whether the person changed the message: its text, or a file left out. */
export function textEditChanged(edit: TextEdit): boolean {
  const { text, files } = original(edit.message);

  return edit.text !== text || edit.kept.length !== files.length;
}

/**
 * The composer's draft once an edit closes without saving. A change the person made joins the
 * draft after what was there, so nothing typed is lost.
 */
export function draftAfterEdit(draft: string, edit: TextEdit): string {
  if (!textEditChanged(edit) || edit.text.trim() === "") return draft;

  return draftWithReturned(draft, edit.text);
}

/** `returned` put back ahead of the draft, such as a message the server refused. */
export function draftWithReturned(draft: string, returned: string): string {
  if (returned.trim() === "") return draft;

  return draft.trim() === "" ? returned : `${returned}\n\n${draft}`;
}

/**
 * Whether the queued message open for editing has left the chat's inbox, sent or removed, while
 * no save is in flight. Undefined `inbox` means the chat isn't read yet, which says nothing.
 */
export function textEditLost(edit: TextEdit, inbox: readonly StoreItem[] | undefined): boolean {
  if (edit.message.kind !== "queued" || edit.saving || inbox === undefined) return false;
  const id = edit.message.item.id;

  return !inbox.some((item) => item.id === id);
}

/**
 * What saving an edit sends. `attached` counts the files the composer adds to it, which only a
 * sent message's edit takes: an inbox item can name only files already on the server.
 */
export function editSave(edit: TextEdit, attached: number): EditSave {
  if (edit.saving) return { kind: "busy" };
  const text = edit.text.trim();
  const added = edit.message.kind === "sent" ? attached : 0;

  if (text === "" && edit.kept.length === 0 && added === 0) return { kind: "empty" };

  return edit.message.kind === "queued"
    ? {
        kind: "queued",
        item: edit.message.item.id,
        text,
        files: edit.kept.map((file) => ({ path: file.path })),
      }
    : { kind: "sent", entry: edit.message.entry, text, files: edit.kept };
}

/**
 * What the composer says when the server won't save an edit because its message is gone, by the
 * refusal's code: `conflict` once it was sent, `not_found` once it was removed. Undefined for any
 * other refusal, which leaves the edit open.
 */
export function editEndedNotice(code: string | undefined): string | undefined {
  if (code === "conflict") return EDIT_ENDED_NOTICES.sent;
  if (code === "not_found") return EDIT_ENDED_NOTICES.missing;

  return undefined;
}

/**
 * How a message joins the chat: with the person's chosen delivery while a run goes, and plainly
 * otherwise, since a message to an idle chat starts its run either way.
 */
export function sendDelivery(running: boolean, chosen: StoreDelivery): StoreDelivery | undefined {
  return running ? chosen : undefined;
}

/**
 * The queued item `id` can move ahead of with `inbox.move`: the queued one just before it.
 * Undefined when it is first in the queue, or not queued.
 */
export function earlierQueued(inbox: readonly StoreItem[], id: IdEntry): IdEntry | undefined {
  const queued = inbox.filter((item) => item.delivery === "queue");
  const at = queued.findIndex((item) => item.id === id);

  return at > 0 ? queued[at - 1]?.id : undefined;
}
