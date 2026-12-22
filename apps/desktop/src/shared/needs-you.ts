import type { ActivityRecord } from "@nyte-ai/sdk/server";

export function needsYou(records: readonly ActivityRecord[]): ReadonlySet<string> {
  const keys = new Set<string>();

  for (const record of records) {
    if (record.state !== "blocked") continue;
    keys.add(record.chat === undefined ? `record:${record.id}` : `chat:${record.chat}`);
  }

  return keys;
}
