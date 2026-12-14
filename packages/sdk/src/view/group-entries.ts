import { showsThinking } from "./tool-words.ts";
import type { ThinkingMessage, ToolMessage } from "./tool-words.ts";
import type { StepMessage } from "./turn-parts.ts";
import { partKey } from "./work-to-messages.ts";

const BROWSER_TOOLS = [
  "browser_open",
  "browser_snapshot",
  "browser_click",
  "browser_type",
  "browser_press",
  "browser_scroll",
  "browser_wait",
  "browser_console",
  "browser_capture",
  "browser_evaluate",
] as const;

/** One thing the agent did in its browser: the call, and which of the browser's tools it is. */
export interface BrowserStep {
  readonly message: ToolMessage;
  readonly tool: (typeof BROWSER_TOOLS)[number];
}

/**
 * One line inside a step group: a thought, a tool call with the calls merged into it, or a run of
 * browser calls.
 */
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
    }
  | { readonly kind: "browser"; readonly key: string; readonly steps: readonly BrowserStep[] };

/**
 * The lines a step group shows, merging consecutive browser calls, and consecutive thoughts when
 * `mergeThinking`.
 */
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

    const tool = BROWSER_TOOLS.find((name) => name === message.state.name);

    if (tool !== undefined) {
      if (previous?.kind === "browser") {
        entries[entries.length - 1] = {
          ...previous,
          steps: [...previous.steps, { message, tool }],
        };
      } else entries.push({ kind: "browser", key: message.id, steps: [{ message, tool }] });
      continue;
    }

    entries.push({ kind: "tool", key: message.id, message, calls: message.calls ?? [] });
  }

  return entries;
}
