import type { Events } from "@nyte-ai/sdk/server";
import { mergeText } from "./remote-edits.ts";

/** Unsaved text, and the text of the file that it was made from. */
export interface UnsavedText {
  readonly base: string;
  readonly text: string;
}

/**
 * Joins unsaved text with a document whose server doesn't know it, since it restarted. A base in the
 * answer goes along with the text: the file changed since, and the server has to say so.
 */
export function rejoinText(
  unsaved: UnsavedText,
  latest: Pick<Events<"documents.open">, "text" | "dirty">,
): { readonly text: string; readonly base: string | undefined } {
  const theirs = latest.text ?? "";
  const { base, text } = unsaved;

  if (text === base || text === theirs) return { text: theirs, base: undefined };

  return latest.dirty === true
    ? { text: mergeText(base, text, theirs), base: undefined }
    : { text, base: theirs === base ? undefined : base };
}
