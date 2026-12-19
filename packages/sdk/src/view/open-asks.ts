import type { ActivityAction, ActivityRecord, IdChat, Params } from "../server/client.ts";

/** What a chat waits on the owner for, its own asks before its subagents'. */
export interface OpenAsks {
  /** The questions, in the order the question card takes them. */
  readonly questions: readonly ActivityRecord[];
  /** The first permission, sign-in or untyped ask, answered with one of its actions or text. */
  readonly approval: ActivityRecord | undefined;
  /** The first request for a secret. */
  readonly secret: ActivityRecord | undefined;
}

const NO_CHATS: ReadonlySet<IdChat> = new Set();

/**
 * The blocked records `chat` shows: its own, those no chat holds, then those of `below`, the
 * subagents it started, whose asks hold up its run too. Records from the `terminal` app are left
 * out, since a program waiting in a terminal is answered in that terminal, not in the chat.
 */
export function openAsks(
  records: readonly ActivityRecord[],
  chat: IdChat,
  below: ReadonlySet<IdChat> = NO_CHATS,
): OpenAsks {
  const blocked = records.filter(
    (record) => record.state === "blocked" && record.app !== "terminal",
  );
  const own = blocked.filter((record) => record.chat === undefined || record.chat === chat);
  const theirs = blocked.filter((record) => record.chat !== undefined && below.has(record.chat));
  const shown = [...own, ...theirs];

  return {
    questions: shown.filter((record) => record.kind === "question"),
    approval: shown.find(
      (record) =>
        record.kind === "permission" || record.kind === "auth" || record.kind === undefined,
    ),
    secret: shown.find((record) => record.kind === "secret"),
  };
}

/** How long a saved secret is kept: a number of days, or `null` to keep it until deleted. */
export type SecretDays = 1 | 3 | 7 | 30 | null;

/** The lifetimes a secret card offers, the first the default. */
export const SECRET_LIFETIMES: readonly { readonly days: SecretDays; readonly label: string }[] = [
  { days: 1, label: "Delete after 24 hours" },
  { days: 3, label: "Delete after 3 days" },
  { days: 7, label: "Delete after 7 days" },
  { days: 30, label: "Delete after 30 days" },
  { days: null, label: "Never delete" },
];

/** What `activity.act` takes to save `value` as the secret `record` asks for. */
export function secretParams(
  record: Pick<ActivityRecord, "id">,
  value: string,
  days: SecretDays,
): Params<"activity.act"> {
  return days === null ? { id: record.id, text: value } : { id: record.id, text: value, days };
}

/** What `activity.act` takes to decline a secret request: its first action, else a dismissal. */
export function declineSecretParams(
  record: Pick<ActivityRecord, "id" | "actions">,
): Params<"activity.act"> {
  const decline = record.actions?.[0];

  return decline === undefined
    ? { id: record.id, dismiss: true }
    : { id: record.id, action: decline.id };
}

const DENY_ACTION_IDS = new Set(["deny", "decline", "reject", "cancel", "skip", "no"]);

/** The action that turns an approval down: one named so, else the last of several. */
export function denyAction(record: Pick<ActivityRecord, "actions">): ActivityAction | undefined {
  const actions = record.actions ?? [];

  return (
    actions.find((action) => DENY_ACTION_IDS.has(action.id.toLowerCase())) ??
    (actions.length > 1 ? actions.at(-1) : undefined)
  );
}

/** An approval's heading: its own title, else what kind of ask it is. */
export function approvalTitle(record: Pick<ActivityRecord, "title" | "kind">): string {
  const title = record.title?.trim();

  if (title !== undefined && title !== "") return title;

  switch (record.kind) {
    case "auth":
      return "Authentication required";
    case "permission":
      return "Permission required";
    default:
      return "Action needed";
  }
}
