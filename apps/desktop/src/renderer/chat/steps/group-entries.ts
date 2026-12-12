import { showsThinking } from "../tools/tool-words.ts";
import type { ThinkingMessage, ToolMessage } from "../tools/tool-words.ts";
import type { StepMessage } from "../turn-parts.ts";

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
        key: message.id,
        message,
        markdown: message.state.markdown,
      });
      continue;
    }

    entries.push({ kind: "tool", key: message.id, message, calls: message.calls ?? [] });
  }

  return entries;
}
