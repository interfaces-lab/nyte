import type { StoreChangedFile } from "@nyte-ai/sdk/server";
import type { ThinkingMessage } from "./presentation.ts";
import { reasoningHeading } from "./reasoning-heading.ts";
import { stepGroupFacts } from "./step-group-presentation.ts";
import type { StepGroupFacts } from "./step-group-presentation.ts";
import type { StepEntry } from "./step-entries.ts";
import type { StepMessage } from "./transcript-presentation.ts";

interface ChangesRow {
  readonly state: "pending" | "ready";
  readonly files: readonly StoreChangedFile[];
}

interface StepRow {
  readonly messages: readonly StepMessage[];
  readonly running: boolean;
}

export type StepRowView =
  | { readonly kind: "entry"; readonly entry: StepEntry }
  | { readonly kind: "group"; readonly facts: StepGroupFacts };

export function stepRowView(row: StepRow): StepRowView {
  const facts = stepGroupFacts(row.messages, row.running);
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
  message: ThinkingMessage,
  markdown: string,
  unfolded: boolean,
): ThoughtView | null {
  const streaming = message.status.kind === "live";

  if (markdown.trim() === "" && !streaming) return null;
  const split = streaming || unfolded ? undefined : reasoningHeading(markdown);
  const label = streaming ? "Thinking" : (split?.title ?? "Thought");
  const body = split === undefined ? markdown : split.body;

  if (body.trim() === "") return { kind: "label", streaming, label };

  return { kind: unfolded ? "unfolded" : "folded", streaming, label, body };
}

export interface ThoughtProse {
  readonly markdown: string;
  readonly streaming: boolean;
}

export function thoughtProse(
  message: ThinkingMessage,
  markdown: string,
  titled: boolean,
): ThoughtProse {
  const streaming = message.status.kind === "live";

  return { markdown: titled && !streaming ? reasoningHeading(markdown).body : markdown, streaming };
}

export type ChangesRowView =
  | { readonly kind: "reserved" }
  | { readonly kind: "card"; readonly files: ChangesRow["files"] };

export function changesRowView(row: ChangesRow): ChangesRowView | null {
  if (row.state === "pending") return { kind: "reserved" };

  return row.files.length > 0 ? { kind: "card", files: row.files } : null;
}
