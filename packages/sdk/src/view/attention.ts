import type { ActivityRecord, ChatsRow, IdChat, SettingsSetting } from "../server/client.ts";
import { chatDisplayTitle, parseTimestampMs } from "./format.ts";

/** Why a chat calls for the owner: it waits on an answer, its run failed, or it finished. */
export type AlertState = "waiting" | "failed" | "done";

/**
 * The server's `notifications.*` settings: `notifications.when` read as a switch per state, and
 * `notifications` off when it picks none.
 */
export interface AlertSettings {
  readonly notifications: boolean;
  readonly waiting: boolean;
  readonly failed: boolean;
  readonly done: boolean;
  readonly subagents: boolean;
}

const WHEN_SETTING = "notifications.when";

const SUBAGENTS_SETTING = "notifications.subagents";

/** The server's defaults, for a setting it doesn't declare. */
export const DEFAULT_ALERT_SETTINGS: AlertSettings = {
  notifications: true,
  waiting: true,
  failed: true,
  done: false,
  subagents: false,
};

/**
 * Reads {@linkcode AlertSettings} from `settings.watch`, falling back to {@linkcode
 * DEFAULT_ALERT_SETTINGS} for any the server doesn't declare.
 */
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

/** What a notification about a chat says, keyed so a changed key is news. */
export type ChatAlert =
  | { readonly key: string; readonly state: undefined }
  | { readonly key: string; readonly state: AlertState; readonly body: string };

/** The body of a notification about a chat that waits on the owner's answer. */
export const ASKED = "Needs your answer";

const ASKING = ":asking";

const ENDED = "ended:";

/**
 * The one rule for whether a chat waits on the person. A chat with a blocked record (a question,
 * secret or approval) waits; so does a chat whose subagent waits, since the person answers through
 * it, keyed as the alert it interrupts plus `:asking`. `asks` maps a chat to its first blocked
 * record; `asksBelow` holds the chats with a listed subagent that asks.
 */
export function chatAlert(
  row: ChatsRow,
  asks: ReadonlyMap<IdChat, string>,
  asksBelow: ReadonlySet<IdChat>,
): ChatAlert {
  const own = ownAlert(row, asks.get(row.id));

  return own.state === "waiting" || !asksBelow.has(row.id)
    ? own
    : { key: `${own.key}${ASKING}`, state: "waiting", body: ASKED };
}

function ownAlert(row: ChatsRow, ask: string | undefined): ChatAlert {
  if (ask !== undefined) return { key: `waiting:${ask}`, state: "waiting", body: ASKED };

  switch (row.status) {
    case "queued":
    case "running":
    case "stopping":
    case "unresponsive":
      return { key: "working", state: undefined };
    case "failed":
      return { key: `${ENDED}failed`, state: "failed", body: "Failed" };
    case "stopped":
      return { key: `${ENDED}stopped`, state: undefined };
    case "completed":
    case undefined:
      return { key: `${ENDED}done`, state: "done", body: "Done" };
  }
}

/** Whether `alert` is news after `previous`, the last key a reader had: a changed key is, but not a return to the alert an ask below interrupted. */
export function alertNews(previous: string | undefined, alert: ChatAlert): boolean {
  return alert.key !== previous && previous !== `${alert.key}${ASKING}`;
}

/**
 * Whether a chat's alert is told on the chat itself. A top-level chat's always is. A subagent's ask
 * is told on its parent, unless the parent does not ask for it (`parentAsks`). Any other alert of a
 * chat below is told only when `belowEnds`.
 */
export function alertsOnChat(
  row: Pick<ChatsRow, "parent">,
  alert: ChatAlert,
  parentAsks: boolean,
  belowEnds: boolean,
): boolean {
  if (row.parent === undefined) return true;

  if (alert.state !== "waiting") return belowEnds;

  return !parentAsks;
}

/** One notification to show, as {@linkcode AttentionPlan.deliveries} lists it. */
export interface AttentionDelivery {
  readonly chat: IdChat;
  readonly state: AlertState;
  readonly title: string;
  readonly body: string;
  readonly sound: boolean;
}

/** The alert key a reader had per chat. */
export type AttentionSeen = ReadonlyMap<IdChat, string>;

/** What to notify about now, and the alert keys to remember for the next plan. */
export interface AttentionPlan {
  readonly seen: AttentionSeen;
  readonly deliveries: readonly AttentionDelivery[];
}

/** Each chat's first blocked record, the asks a chat waits on. */
export function chatAsks(records: readonly ActivityRecord[]): ReadonlyMap<IdChat, string> {
  const asks = new Map<IdChat, string>();

  for (const record of records) {
    if (record.state === "blocked" && record.chat !== undefined && !asks.has(record.chat)) {
      asks.set(record.chat, record.id);
    }
  }

  return asks;
}

/**
 * What to tell the person, from the chat rows and blocked records now and the keys seen last time.
 * The first plan (no `previous`) delivers nothing. A chat seen for the first time is news only when
 * it was created after `since` and waits; a run's end is news only after the chat was seen working
 * or waiting, since a row doesn't name its run.
 */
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

  const attended = input.rows.map((row) => ({ row, alert: chatAlert(row, asks, asksBelow) }));

  const asking = new Set(
    attended.flatMap((entry) =>
      entry.row.archived !== true && entry.alert.state === "waiting" ? [entry.row.id] : [],
    ),
  );

  const deliveries = attended.flatMap(({ row, alert }) => {
    const before = previous?.get(row.id);

    if (previous === undefined || alert.state === undefined) return [];

    const moved =
      before === undefined
        ? alert.state === "waiting" && parseTimestampMs(row.created_at) >= input.since
        : alertNews(before, alert) && (alert.state === "waiting" || !before.startsWith(ENDED));

    const counted =
      row.archived !== true &&
      alertsOnChat(
        row,
        alert,
        row.parent !== undefined && asking.has(row.parent),
        settings.subagents,
      );

    if (!moved || !counted || !settings.notifications || !settings[alert.state]) return [];

    return [
      {
        chat: row.id,
        state: alert.state,
        title: chatDisplayTitle(row),
        body: alert.body,
        sound: alert.state !== "done",
      },
    ];
  });

  return {
    seen: new Map(attended.map(({ row, alert }) => [row.id, alert.key])),
    deliveries,
  };
}
