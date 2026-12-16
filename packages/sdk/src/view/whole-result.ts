import type { ChatsEntry } from "../server/client.ts";
import type { ToolPartState } from "./work-to-messages.ts";

/**
 * A call with the whole result `entries.read` answered for its clipped one: the entry's text in
 * place of the clipped output, or of why it failed. A call that is still running, or ended with
 * no output to show, stays as it is.
 */
export function withWholeResult(state: ToolPartState, entry: ChatsEntry): ToolPartState {
  if (state.phase !== "ok" && state.phase !== "failed") return state;
  const output = entry.message.parts
    .flatMap((part) => (part.type === "text" && part.text !== undefined ? [part.text] : []))
    .join("\n\n");

  return { ...state, output };
}
