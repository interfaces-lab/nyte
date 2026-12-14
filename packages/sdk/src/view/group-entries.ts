import { showsThinking } from "./tool-words.ts";
import type { ThinkingMessage, ToolMessage } from "./tool-words.ts";
import type { StepMessage } from "./turn-parts.ts";
import { partKey } from "./work-to-messages.ts";

/** One line inside a step group: a thought, or a tool call with the calls merged into it. */
export type StepEntry =
  | {
      readonly kind: "thinking";
      readonly key: string;
      readonly message: ThinkingMessage;
      readonly markdown: string;
    }
  | {
      readonly kind: "tool";
      readonly key: string;
      readonly message: ToolMessage;
      readonly calls: readonly ToolMessage[];
    };

/** The lines a step group shows, merging consecutive thoughts when `mergeThinking`. */
export function stepEntries(
  messages: readonly StepMessage[],
  mergeThinking: boolean,
): readonly StepEntry[] {
  const entries: StepEntry[] = [];

  for (const message of messages) {
    const previous = entries.at(-1);

    if (showsThinking(message)) {
      if (message.state.markdown.trim() === "") continue;

      if (mergeThinking && previous?.kind === "thinking") {
        entries[entries.length - 1] = {
          ...previous,
          message,
          markdown: `${previous.markdown}\n\n${message.state.markdown}`,
        };
        continue;
      }

      entries.push({
        kind: "thinking",
        key: partKey(message),
        message,
        markdown: message.state.markdown,
      });
      continue;
    }

    entries.push({ kind: "tool", key: message.id, message, calls: message.calls ?? [] });
  }

  return entries;
}
