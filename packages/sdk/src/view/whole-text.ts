import type { ChatsEntry, ChatsTurn, IdEntry } from "../server/client.ts";
import type { TurnSteps } from "./transcript-turns.ts";

export interface ClippedText {
  readonly key: string;
  readonly entry: IdEntry;
  readonly part: number | undefined;
}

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

export function entryText(entry: ChatsEntry, part: number | undefined): string {
  if (part !== undefined) return entry.message.parts[part]?.text ?? "";

  return entry.message.parts
    .flatMap((said) => (said.type === "text" && said.text !== undefined ? [said.text] : []))
    .join("\n\n");
}
