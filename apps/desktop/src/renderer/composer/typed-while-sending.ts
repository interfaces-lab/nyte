import type { StoreFile } from "@nyte-ai/sdk/server";
import { nextDraft } from "@nyte-ai/sdk/view";
import type { ComposerDraft, ComposerView, QueuedEdit } from "@nyte-ai/sdk/view";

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
