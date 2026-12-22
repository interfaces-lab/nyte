import type { StepPart } from "./turn-groups.ts";
import { partKey } from "./step-parts.ts";
import type { ThinkingPart, ToolPart } from "./step-parts.ts";

const BROWSER_TOOLS = [
  "browser_open",
  "browser_navigate",
  "browser_close",
  "browser_pages",
  "browser_snapshot",
  "browser_click",
  "browser_type",
  "browser_press",
  "browser_scroll",
  "browser_wait",
  "browser_console",
  "browser_capture",
  "browser_evaluate",
  "browser_dialog",
  "browser_steps",
] as const;

/** One thing the agent did in its browser: the call, and which of the browser's tools it is. */
export interface BrowserStep {
  readonly call: ToolPart;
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
      readonly part: ThinkingPart;
      readonly markdown: string;
    }
  | {
      readonly kind: "tool";
      readonly key: string;
      readonly call: ToolPart;
      readonly calls: readonly ToolPart[];
    }
  | { readonly kind: "browser"; readonly key: string; readonly steps: readonly BrowserStep[] };

/**
 * The lines a step group shows, merging consecutive browser calls, and consecutive thoughts when
 * `mergeThinking`.
 */
export function stepEntries(
  parts: readonly StepPart[],
  mergeThinking: boolean,
): readonly StepEntry[] {
  const entries: StepEntry[] = [];

  for (const part of parts) {
    const previous = entries.at(-1);

    if (part.kind === "thinking") {
      if (part.markdown.trim() === "") continue;

      if (mergeThinking && previous?.kind === "thinking") {
        entries[entries.length - 1] = {
          ...previous,
          part,
          markdown: `${previous.markdown}\n\n${part.markdown}`,
        };
        continue;
      }

      entries.push({ kind: "thinking", key: partKey(part), part, markdown: part.markdown });
      continue;
    }

    const tool = BROWSER_TOOLS.find((name) => name === part.name);

    if (tool !== undefined) {
      if (previous?.kind === "browser") {
        entries[entries.length - 1] = {
          ...previous,
          steps: [...previous.steps, { call: part, tool }],
        };
      } else entries.push({ kind: "browser", key: part.id, steps: [{ call: part, tool }] });
      continue;
    }

    entries.push({ kind: "tool", key: part.id, call: part, calls: part.calls ?? [] });
  }

  return entries;
}
