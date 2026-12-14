import type { StoreChangedFile } from "../server/client.ts";
import type { ThinkingMessage } from "./tool-words.ts";
import { thinkingHeading } from "./thinking-heading.ts";
import { stepGroupFacts } from "./group-headline.ts";
import type { StepGroupFacts } from "./group-headline.ts";
import type { StepEntry } from "./group-entries.ts";
import type { StepMessage } from "./turn-parts.ts";

interface ChangesRow {
  readonly state: "pending" | "ready";
  readonly files: readonly StoreChangedFile[];
  /** How many files changed past those in `files`. */
  readonly more: number;
}

interface StepRow {
  readonly messages: readonly StepMessage[];
  readonly running: boolean;
}

/** How a run of steps shows: one line on its own, or a group. */
export type StepRowView =
  | { readonly kind: "entry"; readonly entry: StepEntry }
  | { readonly kind: "group"; readonly facts: StepGroupFacts };

/** Whether a run of steps shows as one line or as a group. */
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

/** How a thought shows: a label alone, or folded or unfolded with its text. */
export type ThoughtView =
  | { readonly kind: "label"; readonly streaming: boolean; readonly label: string }
  | {
      readonly kind: "folded" | "unfolded";
      readonly streaming: boolean;
      readonly label: string;
      readonly body: string;
    };

/** How a thought shows, or `null` when it has nothing to show. */
export function thoughtView(
  message: ThinkingMessage,
  markdown: string,
  unfolded: boolean,
): ThoughtView | null {
  const streaming = message.status.kind === "live";

  if (markdown.trim() === "" && !streaming) return null;
  const split = streaming || unfolded ? undefined : thinkingHeading(markdown);
  const label = streaming ? "Thinking" : (split?.title ?? "Thought");
  const body = split === undefined ? markdown : split.body;

  if (body.trim() === "") return { kind: "label", streaming, label };

  return { kind: unfolded ? "unfolded" : "folded", streaming, label, body };
}

/** A thought's text as a group shows it. */
export interface ThoughtProse {
  readonly markdown: string;
  readonly streaming: boolean;
}

/** A thought's text, without its title when the group took it. */
export function thoughtProse(
  message: ThinkingMessage,
  markdown: string,
  titled: boolean,
): ThoughtProse {
  const streaming = message.status.kind === "live";

  return { markdown: titled && !streaming ? thinkingHeading(markdown).body : markdown, streaming };
}

/** How a turn's changed files show: room held while pending, or the card. */
export type ChangesRowView =
  | { readonly kind: "reserved" }
  | { readonly kind: "card"; readonly files: ChangesRow["files"]; readonly more: number };

/** How a turn's changed files show, or `null` when it changed none. */
export function changesRowView(row: ChangesRow): ChangesRowView | null {
  if (row.state === "pending") return { kind: "reserved" };

  return row.files.length > 0 ? { kind: "card", files: row.files, more: row.more } : null;
}
