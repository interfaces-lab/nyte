import type { ChatsEntry } from "../server/client.ts";
import type { ToolPart } from "./step-parts.ts";

export function withWholeResult(call: ToolPart, entry: ChatsEntry): ToolPart {
  if (call.phase !== "ok" && call.phase !== "failed") return call;
  const output = entry.message.parts
    .flatMap((part) => (part.type === "text" && part.text !== undefined ? [part.text] : []))
    .join("\n\n");

  return { ...call, output };
}
