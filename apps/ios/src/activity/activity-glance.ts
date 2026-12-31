import type { ActivityRecord, ChatsRow } from "@nyte-ai/sdk/server";
import {
  chatDisplayTitle,
  chatMarks,
  parseTimestampMs,
  taskEnded,
  withoutCommands,
} from "@nyte-ai/sdk/view";
import { GLANCED } from "../widget/work-props.ts";
import type { WaitingChat, WorkProps, WorkingChat } from "../widget/work-props.ts";

export function glanceWork({
  server,
  rows,
  records,
}: {
  server: string;
  rows: readonly ChatsRow[];
  records: readonly ActivityRecord[];
}): WorkProps {
  const current = records.filter((record) => record.late !== true);
  const marks = chatMarks(rows, withoutCommands(current));
  const listed = new Map(rows.map((row) => [row.id, row]));
  const waiting = new Map<string, WaitingChat>();

  for (const record of current) {
    const row = record.chat === undefined ? undefined : listed.get(record.chat);

    if (record.state !== "blocked" || row === undefined) continue;
    if (row.archived === true || waiting.has(row.id)) continue;
    waiting.set(row.id, { chat: row.id, title: chatDisplayTitle(row), kind: record.kind });
  }

  const working = rows.flatMap((row): WorkingChat[] => {
    const mark = marks(row);

    if (row.parent !== undefined || row.archived === true) return [];
    if (mark === "waiting" || taskEnded(mark)) return [];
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
