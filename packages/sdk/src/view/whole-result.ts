import type { ChatsEntry } from "../server/client.ts";
import type { ToolOutcome, ToolPartState } from "./work-to-messages.ts";

function wholeOutcome(outcome: ToolOutcome, text: string): ToolOutcome {
  switch (outcome.kind) {
    case "ok":
      return {
        kind: "ok",
        content: [
          ...(text === "" ? [] : [{ kind: "text" as const, text }]),
          ...outcome.content.filter((content) => content.kind === "file"),
        ],
      };
    case "failed":
      return { kind: "failed", message: text };
    case "rejected":
      return { kind: "rejected", reason: text };
    case "stopped":
    case "interrupted":
      return outcome;
  }
}

/**
 * A settled call with the whole result `entries.read` answered for its clipped one: the entry's
 * text in place of the clipped text, its images kept. A call still running stays as it is.
 */
export function withWholeResult(state: ToolPartState, entry: ChatsEntry): ToolPartState {
  if (state.phase !== "settled") return state;
  const text = entry.message.parts
    .flatMap((part) => (part.type === "text" && part.text !== undefined ? [part.text] : []))
    .join("\n\n");

  return { ...state, outcome: wholeOutcome(state.outcome, text) };
}
