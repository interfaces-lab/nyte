import type { IdChat, IdEntry } from "@nyte-ai/sdk/server";
import type { ComposerView } from "@nyte-ai/sdk/view";

export interface SentContent {
  readonly text: string;
  readonly files: readonly string[];
}

/** What a draft was last sent as. Sent again unchanged, it goes under the same ID. */
export interface DraftSent extends SentContent {
  readonly id: IdEntry;
  /** The text it went out as, when a reference in it was filled in on the way. */
  readonly as?: string;
}

interface SentView {
  readonly sent: DraftSent;
  readonly chat?: IdChat | undefined;
}

const sentViews = new WeakMap<ComposerView, SentView>();

/** Remembers what a view went out as, for when its send fails and it is put back in a draft. */
export function keepSentView(view: ComposerView, sent: SentView): void {
  sentViews.set(view, sent);
}

export function sentView(view: ComposerView): SentView | undefined {
  return sentViews.get(view);
}

/** Remembers the text a view goes out as: under one ID, the server takes only that one. */
export function keepSentText(view: ComposerView, as: string): void {
  const kept = sentViews.get(view);

  if (kept !== undefined) sentViews.set(view, { ...kept, sent: { ...kept.sent, as } });
}

export function sameMessage(sent: DraftSent | undefined, content: SentContent): sent is DraftSent {
  return (
    sent?.text === content.text && JSON.stringify(sent.files) === JSON.stringify(content.files)
  );
}
