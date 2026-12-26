import type { ActivityRecord, ChatsRow, IdChat, SettingsSetting } from "../server/client.ts";
import { chatDisplayTitle, parseTimestampMs, taskStateForChat } from "./format.ts";
import { backgroundByParent, rowMark } from "./row-mark.ts";
import type { ChatMarks } from "./session-view.ts";
import { chatsWithJobs, withoutCommands } from "./tasks.ts";

export type AlertState = "waiting" | "failed" | "done";

export interface AlertSettings {
  readonly notifications: boolean;
  readonly waiting: boolean;
  readonly failed: boolean;
  readonly done: boolean;
  readonly subagents: boolean;
}

const WHEN_SETTING = "notifications.when";

const SUBAGENTS_SETTING = "notifications.subagents";

export const DEFAULT_ALERT_SETTINGS: AlertSettings = {
  notifications: true,
  waiting: true,
  failed: true,
  done: false,
  subagents: false,
};

export function readAlertSettings(settings: readonly SettingsSetting[]): AlertSettings {
  const read = (id: string): unknown => {
    const setting = settings.find((entry) => entry.id === id);

    return setting?.value ?? setting?.default;
  };
  const when = read(WHEN_SETTING);
  const subagents = read(SUBAGENTS_SETTING);
  const picked = Array.isArray(when)
    ? {
        notifications: when.length > 0,
        waiting: when.includes("waiting"),
        failed: when.includes("failed"),
        done: when.includes("done"),
      }
    : DEFAULT_ALERT_SETTINGS;

  return {
    ...picked,
    subagents: typeof subagents === "boolean" ? subagents : DEFAULT_ALERT_SETTINGS.subagents,
  };
}

type ChatAlert =
  | { readonly key: string; readonly state: undefined }
  | { readonly key: string; readonly state: AlertState; readonly body: string };

export const ASKED = "Needs your answer";

const ASKING = ":asking";

const ENDED = "ended:";

const BACKGROUND = "background";

const FAILED_RUN = " failed:";

function seenKey(row: ChatsRow, alert: ChatAlert): string {
  return row.last_failed === undefined ? alert.key : `${alert.key}${FAILED_RUN}${row.last_failed}`;
}

function readSeen(seen: string): { readonly key: string; readonly failedRun: string | undefined } {
  const at = seen.lastIndexOf(FAILED_RUN);

  return at === -1
    ? { key: seen, failedRun: undefined }
    : { key: seen.slice(0, at), failedRun: seen.slice(at + FAILED_RUN.length) };
}

const FAILED = { key: `${ENDED}failed`, state: "failed", body: "Failed" } as const;

function chatAlert(
  row: ChatsRow,
  ask: string | undefined,
  askedBelow: boolean,
  worksBelow: boolean,
): ChatAlert {
  const own = ownAlert(row, ask, worksBelow);

  return own.state === "waiting" || !askedBelow
    ? own
    : { key: `${own.key}${ASKING}`, state: "waiting", body: ASKED };
}

function ownAlert(row: ChatsRow, ask: string | undefined, worksBelow: boolean): ChatAlert {
  if (ask !== undefined) return { key: `waiting:${ask}`, state: "waiting", body: ASKED };

  switch (row.status) {
    case "queued":
    case "running":
    case "stopping":
    case "unresponsive":
      return { key: "working", state: undefined };
    case "failed":
      return FAILED;
    case "stopped":
      return { key: `${ENDED}stopped`, state: undefined };
    case "completed":
    case undefined:
      return worksBelow
        ? { key: BACKGROUND, state: undefined }
        : { key: `${ENDED}done`, state: "done", body: "Done" };
  }
}

function alertNews(before: string, alert: ChatAlert): boolean {
  switch (alert.state) {
    case "waiting":
      return before !== alert.key && !(before.endsWith(ASKING) && alert.key.endsWith(ASKING));
    case "failed":
      return !before.startsWith(ENDED);
    case "done":
      return !before.startsWith(ENDED) && before !== BACKGROUND;
    case undefined:
      return false;
  }
}

function alertsOnChat(
  row: Pick<ChatsRow, "parent">,
  alert: ChatAlert,
  parentAsks: boolean,
  belowEnds: boolean,
): boolean {
  if (row.parent === undefined) return true;

  if (alert.state !== "waiting") return belowEnds;

  return !parentAsks;
}

export interface AttentionDelivery {
  readonly chat: IdChat;
  readonly state: AlertState;
  readonly title: string;
  readonly body: string;
  readonly sound: boolean;
}

export type AttentionSeen = ReadonlyMap<IdChat, string>;

export interface AttentionPlan {
  readonly seen: AttentionSeen;
  readonly deliveries: readonly AttentionDelivery[];
}

export function chatAsks(records: readonly ActivityRecord[]): ReadonlyMap<IdChat, string> {
  const asks = new Map<IdChat, string>();

  for (const record of records) {
    if (record.state === "blocked" && record.chat !== undefined && !asks.has(record.chat)) {
      asks.set(record.chat, record.id);
    }
  }

  return asks;
}

/** What each chat's row shows, from its newest run and from what works or asks below it. */
export function chatMarks(
  rows: readonly ChatsRow[],
  records: readonly ActivityRecord[],
): ChatMarks {
  const live = new Map(rows.map((row) => [row.id, row]));
  const blocked = new Set(chatAsks(records).keys());
  const jobs = chatsWithJobs(records);
  const background = backgroundByParent(rows, blocked);

  return (row) =>
    rowMark(taskStateForChat(live.get(row.id) ?? row, blocked, jobs), background.get(row.id));
}

export function planAttention(input: {
  readonly previous: AttentionSeen | undefined;
  readonly rows: readonly ChatsRow[];
  readonly records: readonly ActivityRecord[];
  readonly settings: AlertSettings;
  readonly since: number;
}): AttentionPlan {
  const { previous, settings } = input;
  const asks = chatAsks(input.records);
  const listed = new Map(input.rows.map((row) => [row.id, row]));
  const asksBelow = new Set(
    [...asks.keys()].flatMap((chat) => {
      const parent = listed.get(chat)?.parent;

      return parent === undefined ? [] : [parent];
    }),
  );

  const marks = chatMarks(input.rows, withoutCommands(input.records));
  const attended = input.rows.map((row) => ({
    row,
    alert: chatAlert(row, asks.get(row.id), asksBelow.has(row.id), marks(row) === "background"),
  }));

  const asking = new Set(
    attended.flatMap((entry) =>
      entry.row.archived !== true && entry.alert.state === "waiting" ? [entry.row.id] : [],
    ),
  );

  const deliveries = attended.flatMap(({ row, alert }) => {
    if (previous === undefined) return [];
    const told = previous.get(row.id);
    const before = told === undefined ? undefined : readSeen(told);
    const failedAgain =
      before !== undefined &&
      row.last_failed !== undefined &&
      row.last_failed !== before.failedRun;

    const moved =
      before === undefined
        ? alert.state === "waiting" && parseTimestampMs(row.created_at) >= input.since
        : alertNews(before.key, alert);

    const news: readonly ChatAlert[] = [
      ...(moved && !(failedAgain && alert.state === "failed") ? [alert] : []),
      ...(failedAgain ? [FAILED] : []),
    ];

    return news.flatMap((each) =>
      each.state !== undefined &&
      settings.notifications &&
      settings[each.state] &&
      row.archived !== true &&
      alertsOnChat(
        row,
        each,
        row.parent !== undefined && asking.has(row.parent),
        settings.subagents,
      )
        ? [
            {
              chat: row.id,
              state: each.state,
              title: chatDisplayTitle(row),
              body: each.body,
              sound: each.state !== "done",
            },
          ]
        : [],
    );
  });

  return {
    seen: new Map(attended.map(({ row, alert }) => [row.id, seenKey(row, alert)])),
    deliveries,
  };
}
