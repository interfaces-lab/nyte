import { persistedDraft } from "@nyte-ai/sdk/view";
import type { ComposerDraft, ComposerView } from "@nyte-ai/sdk/view";
import { shownText } from "../shared/message-references.ts";
import type { ComposerAttachment } from "./composer.tsx";

export type ImageAttachment = Extract<ComposerAttachment, { readonly kind: "image" }>;

export function viewHasContent(view: ComposerView): boolean {
  return view.document.text.trim() !== "" || view.attachments.length > 0;
}

export function sameContent(left: ComposerView, right: ComposerView): boolean {
  return (
    left.document.text === right.document.text &&
    left.attachments.length === right.attachments.length &&
    left.attachments.every(({ id }, at) => id === right.attachments[at]?.id)
  );
}

export function draftTitle(draft: ComposerDraft): string {
  return (
    shownText(persistedDraft(draft).document.text)
      .split("\n")
      .find((line) => line.trim() !== "")
      ?.trim() ?? ""
  );
}

export function images(draft: ComposerDraft): readonly ImageAttachment[] {
  return [...draft.composer.attachments, ...(draft.edit?.view.attachments ?? [])].filter(
    (attachment): attachment is ImageAttachment => attachment.kind === "image",
  );
}
