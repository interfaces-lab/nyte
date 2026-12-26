import type { ComposerView } from "@nyte-ai/sdk/view";
import { toast } from "@nyte-ai/ui/toast";
import { composerDrafts, draftHasContent } from "./drafts.ts";
import type { ComposerDrafts, DraftOwner } from "./drafts.ts";

const TOAST_ID = "text-discarded";

const SHOWN_MS = 6000;

let releaseLast: (() => void) | undefined;

/** Call before the text is dropped, so its images last as long as the Undo. */
export function announceDiscarded(
  title: string,
  dropped: ComposerView,
  undo: () => void,
  drafts: ComposerDrafts = composerDrafts,
): void {
  releaseLast?.();
  const release = drafts.sending(dropped);

  releaseLast = release;
  toast.add({
    id: TOAST_ID,
    type: "info",
    title,
    timeout: SHOWN_MS,
    actionProps: {
      children: "Undo",
      onClick: () => {
        undo();
        toast.close(TOAST_ID);
      },
    },
    onClose: release,
  });
}

export function discardDraft(
  owner: DraftOwner,
  onRestored: () => void,
  drafts: ComposerDrafts = composerDrafts,
): void {
  const kept = drafts.read(owner);

  if (kept !== undefined && draftHasContent(kept.draft)) {
    announceDiscarded(
      "Draft deleted",
      kept.draft.composer,
      () => {
        drafts.restoreDraft(owner, kept);
        onRestored();
      },
      drafts,
    );
  }
  drafts.forget(owner);
}
