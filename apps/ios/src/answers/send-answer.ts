import type { Message, SessionId, UserContent } from "@nyte-ai/sdk";
import type { RefusedSend } from "@nyte-ai/sdk/client";
import type { KeyValue } from "../store/saved.ts";

export type SendAnswer =
  | { readonly kind: "sent"; readonly message: Message["id"] }
  | { readonly kind: "unsent" }
  | { readonly kind: "removed" }
  | { readonly kind: "refused"; readonly error: string };

type Delivered =
  | { readonly kind: "sent"; readonly receipt: { readonly message: Message["id"] } }
  | { readonly kind: "unsent" }
  | { readonly kind: "removed" };

export function sendAnswer(
  delivered: Promise<Delivered>,
  describe: (cause: unknown) => string,
): Promise<SendAnswer> {
  return delivered.then(
    (end): SendAnswer =>
      end.kind === "sent" ? { kind: "sent", message: end.receipt.message } : { kind: end.kind },
    (cause: unknown): SendAnswer => ({ kind: "refused", error: describe(cause) }),
  );
}

export function returnedDraft(current: string, sent: string): string {
  return current.trim() === "" ? sent : `${sent}\n\n${current}`;
}

/**
 * The draft once the host holds `sent`: what was typed after it while it was sending, or the
 * draft as it is when it no longer starts with what was sent.
 */
export function clearedDraft(current: string, sent: string): string {
  return current.startsWith(sent) ? current.slice(sent.length).trimStart() : current;
}

function sentText(content: UserContent): string {
  if (typeof content === "string") return content;
  const first = content[0];

  return first?.kind === "text" ? first.text : "";
}

/** Where the draft of `session`'s composer is kept in its host's store, or New Agent's draft for `undefined`. */
export function draftKey(session: SessionId | undefined): string {
  return JSON.stringify(["draft", session ?? "new"]);
}

/** Puts the text of a send the host refused back in its composer. A refused chat start, listed under its own session's id, goes back to New Agent. */
export function returnRefused(
  drafts: Pick<KeyValue, "getString" | "set">,
  send: RefusedSend,
): void {
  const started = String(send.id) === String(send.session);
  const key = draftKey(started ? undefined : send.session);
  drafts.set(key, returnedDraft(drafts.getString(key) ?? "", sentText(send.content)));
}
