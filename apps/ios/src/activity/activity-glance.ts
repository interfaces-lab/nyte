import type { ActivityRecord, ChatsRow } from "@nyte-ai/sdk/server";
import { chatDisplayTitle, parseTimestampMs } from "@nyte-ai/sdk/view";
import { GLANCED } from "./work-props.ts";
import type { WaitingChat, WorkProps, WorkingChat } from "./work-props.ts";

const LIVE: ReadonlySet<ChatsRow["status"]> = new Set([
  "queued",
  "running",
  "stopping",
  "unresponsive",
]);

/**
 * What the Live Activity shows from the feeds the app already watches, by the server's own rule
 * for its pushes, so the activity reads the same whichever of them last drew it: the chats a
 * blocked record that isn't late waits on, then the top-level chats whose runs are going.
 */
export function glanceWork({
  server,
  rows,
  records,
}: {
  server: string;
  rows: readonly ChatsRow[];
  records: readonly ActivityRecord[];
}): WorkProps {
  const listed = new Map(rows.map((row) => [row.id, row]));
  const waiting = new Map<string, WaitingChat>();

  for (const record of records) {
    const row = record.chat === undefined ? undefined : listed.get(record.chat);

    if (record.state !== "blocked" || record.late === true || row === undefined) continue;
    if (row.archived === true || waiting.has(row.id)) continue;
    waiting.set(row.id, { chat: row.id, title: chatDisplayTitle(row), kind: record.kind });
  }

  const working = rows.flatMap((row): WorkingChat[] => {
    if (row.parent !== undefined || row.archived === true || waiting.has(row.id)) return [];
    if (!LIVE.has(row.status)) return [];
    const started = parseTimestampMs(row.started_at);

    return [
      {
        chat: row.id,
        title: chatDisplayTitle(row),
        since: started === 0 ? undefined : Math.floor(started / 1000),
      },
    ];
  });

  return {
    server,
    waiting: [...waiting.values()].slice(0, GLANCED),
    working: working.slice(0, GLANCED),
    waitingCount: waiting.size,
    workingCount: working.length,
  };
}
