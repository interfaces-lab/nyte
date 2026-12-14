import type { ChatsEntry, ChatsTurn, IdEntry } from "../server/client.ts";
import type { TurnSteps } from "./transcript-turns.ts";

/** A text a snapshot holds cut short, and where `entries.read` has it whole. */
export interface ClippedText {
  /** The step's key, or the reply's entry. */
  readonly key: string;
  readonly entry: IdEntry;
  /** The part of the entry that holds a step's text; a reply or a compaction is all its entry says. */
  readonly part: number | undefined;
}

/**
 * The replies, and the text, thinking and compaction steps, that the snapshots hold cut short.
 * A reply's own text step is left out: the reply stands for it.
 */
export function clippedTexts(
  turns: readonly ChatsTurn[],
  work: ReadonlyMap<IdEntry, TurnSteps>,
): readonly ClippedText[] {
  return turns.flatMap((turn): ClippedText[] => {
    const answer = turn.answer;
    const feed = work.get(turn.id);
    const steps = feed?.status === "ready" ? feed.data.steps : [];

    return [
      ...steps.flatMap((step): ClippedText[] => {
        if (step.clipped === undefined || step.kind === "tool" || step.entry === answer?.id) {
          return [];
        }

        return [
          {
            key: step.key,
            entry: step.entry,
            part:
              step.kind === "compaction"
                ? undefined
                : Number(step.key.slice(step.key.lastIndexOf(":") + 1)),
          },
        ];
      }),
      ...(answer?.clipped === undefined
        ? []
        : [{ key: answer.id, entry: answer.id, part: undefined }]),
    ];
  });
}

/** One part's text of an entry read whole, or all the entry says, joined as a reply's text is. */
export function entryText(entry: ChatsEntry, part: number | undefined): string {
  if (part !== undefined) return entry.message.parts[part]?.text ?? "";

  return entry.message.parts
    .flatMap((said) => (said.type === "text" && said.text !== undefined ? [said.text] : []))
    .join("\n\n");
}
