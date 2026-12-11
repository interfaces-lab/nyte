import type { ChatsTurn, IdEntry, StoreSequence } from "@nyte-ai/sdk/server";

export function firstUnreadTurn(
  turns: readonly ChatsTurn[],
  readThrough: StoreSequence,
  openedThrough: StoreSequence,
): IdEntry | undefined {
  if (!readThrough || readThrough === "0") return undefined;
  const seen = BigInt(readThrough);
  const opened = BigInt(openedThrough);
  return turns.find((turn) => {
    const sequence = BigInt(turn.sequence);
    return sequence > seen && sequence <= opened;
  })?.id;
}
