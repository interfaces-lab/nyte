import { thinkingHeading } from "./thinking-heading.ts";
import { stepGroupFacts } from "./group-headline.ts";
import type { StepGroupFacts } from "./group-headline.ts";
import type { StepEntry } from "./group-entries.ts";
import type { StepPart } from "./turn-groups.ts";
import type { ThinkingPart } from "./step-parts.ts";

interface StepRow {
  readonly parts: readonly StepPart[];
  readonly running: boolean;
}

export type StepRowView =
  | { readonly kind: "entry"; readonly entry: StepEntry }
  | { readonly kind: "group"; readonly facts: StepGroupFacts };

export function stepRowView(row: StepRow): StepRowView {
  const facts = stepGroupFacts(row.parts, row.running);
  const only = facts.entries[0];

  if (
    !row.running &&
    facts.entries.length === 1 &&
    only !== undefined &&
    only.kind !== "thinking"
  ) {
    return { kind: "entry", entry: only };
  }

  return { kind: "group", facts };
}

export type ThoughtView =
  | { readonly kind: "label"; readonly streaming: boolean; readonly label: string }
  | {
      readonly kind: "folded" | "unfolded";
      readonly streaming: boolean;
      readonly label: string;
      readonly body: string;
    };

export function thoughtView(
  thought: ThinkingPart,
  markdown: string,
  unfolded: boolean,
): ThoughtView | null {
  const streaming = thought.live;

  if (markdown.trim() === "" && !streaming) return null;
  const split = streaming || unfolded ? undefined : thinkingHeading(markdown);
  const label = streaming ? "Thinking" : (split?.title ?? "Thought");
  const body = split === undefined ? markdown : split.body;

  if (body.trim() === "") return { kind: "label", streaming, label };

  return { kind: unfolded ? "unfolded" : "folded", streaming, label, body };
}
