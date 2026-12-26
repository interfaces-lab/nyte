import type { Connection } from "../connect/index.ts";
import type { ChatsEntry, ChatsStep, ChatsTurn, IdChat, IdEntry } from "../server/client.ts";
import type { TurnSteps } from "./transcript-turns.ts";

export interface ClippedText {
  readonly key: string;
  readonly entry: IdEntry;
  readonly part: number | undefined;
}

export function clippedStep(step: ChatsStep): ClippedText | undefined {
  if (step.clipped === undefined || step.kind === "tool") return undefined;

  return {
    key: step.key,
    entry: step.entry,
    part:
      step.kind === "compaction"
        ? undefined
        : Number(step.key.slice(step.key.lastIndexOf(":") + 1)),
  };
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
      ...steps.flatMap((step) =>
        step.kind === "text" && step.entry === answer?.id ? [] : (clippedStep(step) ?? []),
      ),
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

export async function wholeSent(
  connection: Connection,
  chat: IdChat,
  { id, text = "", clipped }: Pick<ChatsTurn, "id" | "text" | "clipped">,
): Promise<string> {
  if (clipped === undefined) return text;

  return entryText(
    (await connection.call("entries.read", { chat, entry: id }, { waits: false })).entry,
    undefined,
  );
}
