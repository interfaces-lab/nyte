import type {
  ChatsAttachment,
  IdEntry,
  StoreDelivery,
  StoreFile,
  StoreItem,
} from "../server/client.ts";
import { EDIT_ENDED_NOTICES } from "./queued-edit.ts";

export type EditedMessage =
  | { readonly kind: "queued"; readonly item: StoreItem }
  | {
      readonly kind: "sent";
      readonly entry: IdEntry;
      readonly text: string;
      readonly files: readonly StoreFile[];
    };

export interface TextEdit {
  readonly message: EditedMessage;
  readonly text: string;
  readonly kept: readonly StoreFile[];
  readonly saving: boolean;
}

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

export function editedEntry(message: EditedMessage): IdEntry {
  return message.kind === "queued" ? message.item.id : message.entry;
}

export function beginTextEdit(message: EditedMessage): TextEdit {
  const { text, files } = original(message);

  return { message, text, kept: files, saving: false };
}

export function textEditChanged(edit: TextEdit): boolean {
  const { text, files } = original(edit.message);

  return edit.text !== text || edit.kept.length !== files.length;
}

export function draftAfterEdit(draft: string, edit: TextEdit): string {
  if (!textEditChanged(edit) || edit.text.trim() === "") return draft;

  return draftWithReturned(draft, edit.text);
}

export function draftWithReturned(draft: string, returned: string): string {
  if (returned.trim() === "") return draft;

  return draft.trim() === "" ? returned : `${returned}\n\n${draft}`;
}

export function textEditLost(edit: TextEdit, inbox: readonly StoreItem[] | undefined): boolean {
  if (edit.message.kind !== "queued" || edit.saving || inbox === undefined) return false;
  const id = edit.message.item.id;

  return !inbox.some((item) => item.id === id);
}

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

export function editEndedNotice(code: string | undefined): string | undefined {
  if (code === "conflict") return EDIT_ENDED_NOTICES.sent;
  if (code === "not_found") return EDIT_ENDED_NOTICES.missing;

  return undefined;
}

export function sendDelivery(running: boolean, chosen: StoreDelivery): StoreDelivery | undefined {
  return running ? chosen : undefined;
}

export function earlierQueued(inbox: readonly StoreItem[], id: IdEntry): IdEntry | undefined {
  const queued = inbox.filter((item) => item.delivery === "queue");
  const at = queued.findIndex((item) => item.id === id);

  return at > 0 ? queued[at - 1]?.id : undefined;
}
