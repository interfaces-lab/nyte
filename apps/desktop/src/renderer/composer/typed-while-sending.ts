import type { StoreFile } from "@nyte-ai/sdk/server";
import { nextDraft } from "@nyte-ai/sdk/view";
import type { ComposerDraft, ComposerView, QueuedEdit } from "@nyte-ai/sdk/view";

/**
 * What the person typed into a composer after `sent` went out, since the composer stays editable
 * while a message sends. The text is what follows the sent text when they only added to it, and
 * all of it otherwise. The files are the ones attached since. Undefined when they changed nothing.
 */
export function typedSince(sent: ComposerView, now: ComposerView): ComposerView | undefined {
  const had = new Set(sent.attachments.map((attachment) => attachment.id));
  const attachments = now.attachments.filter((attachment) => !had.has(attachment.id));
  const text = now.document.text.startsWith(sent.document.text)
    ? now.document.text.slice(sent.document.text.length).trimStart()
    : now.document.text;

  if (text.trim() === "" && attachments.length === 0) return undefined;

  return {
    document: { text, selectionStart: text.length, selectionEnd: text.length },
    attachments,
  };
}

/**
 * The draft once `inbox.edit` saved the queued message as `saved`, from `sent`, the edit as it was
 * when the save went out. The edit closes, unless the person changed it while it saved: then it
 * stays open on the message as saved, holding their change to save again.
 */
export function savedEdit(
  draft: ComposerDraft,
  sent: QueuedEdit | undefined,
  saved: { readonly text: string; readonly files: readonly StoreFile[] },
): ComposerDraft {
  const edit = draft.edit;

  if (
    edit === undefined ||
    sent === undefined ||
    (edit.view === sent.view && edit.kept === sent.kept)
  ) {
    return nextDraft(draft, { kind: "saved" });
  }
  const shown = new Set(edit.view.attachments.map((attachment) => attachment.id));
  const removed = new Set([
    ...sent.view.attachments
      .filter((attachment) => !shown.has(attachment.id))
      .map((attachment) => attachment.upload.path),
    ...sent.kept.filter((file) => !edit.kept.includes(file)).map((file) => file.path),
  ]);
  const had = new Set(sent.view.attachments.map((attachment) => attachment.id));

  return {
    ...draft,
    edit: {
      item: { ...edit.item, text: saved.text, files: [...saved.files] },
      view: {
        ...edit.view,
        attachments: edit.view.attachments.filter((attachment) => !had.has(attachment.id)),
      },
      kept: saved.files.filter((file) => !removed.has(file.path)),
      saving: false,
    },
  };
}
