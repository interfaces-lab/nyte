import type { ActivityRecord } from "@nyte-ai/sdk/server";

/**
 * What the renderer's Needs You list holds (`shell/use-attention.ts`): one entry per chat with a
 * blocked record, keyed by the chat, and one per blocked record tied to no chat, keyed by the
 * record. The Dock badge counts them.
 */
export function needsYou(records: readonly ActivityRecord[]): ReadonlySet<string> {
  const keys = new Set<string>();

  for (const record of records) {
    if (record.state !== "blocked") continue;
    keys.add(record.chat === undefined ? `record:${record.id}` : `chat:${record.chat}`);
  }

  return keys;
}
