import type { ChatsEntry } from "../server/client.ts";
import type { ToolPart } from "./step-parts.ts";

/**
 * A call with the whole result `entries.read` answered for its clipped one: the entry's text in
 * place of the clipped output, or of why it failed. A call that is still running, or ended with
 * no output to show, stays as it is.
 */
export function withWholeResult(call: ToolPart, entry: ChatsEntry): ToolPart {
  if (call.phase !== "ok" && call.phase !== "failed") return call;
  const output = entry.message.parts
    .flatMap((part) => (part.type === "text" && part.text !== undefined ? [part.text] : []))
    .join("\n\n");

  return { ...call, output };
}
