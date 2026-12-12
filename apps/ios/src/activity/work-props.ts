import type { DynamicLiveActivityProps } from "@use-voltra/ios";

// WARNING: the Live Activity's entry imports this, so it must stay free of React Native and app modules.

/**
 * The Dynamic Live Activity both the app and the server's pushes drive. Its id names the
 * ActivityKit attributes type the server starts by push, so renaming it strands every build.
 */
export const WORK_ACTIVITY = "nyte_work";

/**
 * The name of a server's Live Activity, its static `name` attribute. Each paired server pushes to
 * its own, so two Macs never draw over each other's.
 */
export function workActivityName(server: string): string {
  return `nyte-work-${server}`;
}

export type AskKind = "permission" | "question" | "auth" | "secret";

/** A chat whose agent waits on the owner, and what it waits for. */
export interface WaitingChat {
  readonly chat: string;
  readonly title: string;
  readonly kind: AskKind | undefined;
}

/** A chat whose run is going, and when it was queued, in Unix seconds. */
export interface WorkingChat {
  readonly chat: string;
  readonly title: string;
  readonly since: number | undefined;
}

/**
 * What the Live Activity shows, in the shape of the `props` the server's `push.register` docs
 * describe: up to three chats of each kind, with the counts of all of them.
 */
export interface WorkProps {
  /** The server's id, as `server.version` reports it; links open the chats on it. */
  readonly server: string;
  readonly waiting: readonly WaitingChat[];
  readonly working: readonly WorkingChat[];
  readonly waitingCount: number;
  readonly workingCount: number;
}

/** How many chats of each kind the server puts in the props. */
export const GLANCED = 3;

/** The props as ActivityKit's content state carries them, the same JSON the server sends. */
export function workPropsJson(props: WorkProps): DynamicLiveActivityProps {
  return {
    server: props.server,
    waiting: props.waiting.map(({ chat, title, kind }): DynamicLiveActivityProps =>
      kind === undefined ? { chat, title } : { chat, title, kind },
    ),
    working: props.working.map(({ chat, title, since }): DynamicLiveActivityProps =>
      since === undefined ? { chat, title } : { chat, title, since },
    ),
    waiting_count: props.waitingCount,
    working_count: props.workingCount,
  };
}

/** Reads props from the app or a push, or undefined when they aren't the shape the server sends. */
export function readWorkProps(value: unknown): WorkProps | undefined {
  const record = readRecord(value);
  const server = record?.["server"];
  const waiting = record?.["waiting"];
  const working = record?.["working"];

  if (typeof server !== "string" || !Array.isArray(waiting) || !Array.isArray(working)) {
    return undefined;
  }

  const waitingChats = waiting.flatMap((entry: unknown): WaitingChat[] => {
    const chat = readChat(entry);

    return chat === undefined ? [] : [{ ...chat.named, kind: askKind(chat.record["kind"]) }];
  });
  const workingChats = working.flatMap((entry: unknown): WorkingChat[] => {
    const chat = readChat(entry);

    return chat === undefined ? [] : [{ ...chat.named, since: since(chat.record["since"]) }];
  });

  return {
    server,
    waiting: waitingChats,
    working: workingChats,
    waitingCount: count(record?.["waiting_count"], waitingChats.length),
    workingCount: count(record?.["working_count"], workingChats.length),
  };
}

function readChat(value: unknown):
  | {
      readonly named: { readonly chat: string; readonly title: string };
      readonly record: Readonly<Record<string, unknown>>;
    }
  | undefined {
  const record = readRecord(value);
  const chat = record?.["chat"];
  const title = record?.["title"];

  return record !== undefined && typeof chat === "string" && typeof title === "string"
    ? { named: { chat, title }, record }
    : undefined;
}

function askKind(value: unknown): AskKind | undefined {
  switch (value) {
    case "permission":
    case "question":
    case "auth":
    case "secret":
      return value;
    default:
      return undefined;
  }
}

function since(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

function count(value: unknown, listed: number): number {
  return typeof value === "number" && Number.isInteger(value) && value >= listed ? value : listed;
}

function readRecord(value: unknown): Readonly<Record<string, unknown>> | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;

  return Object.fromEntries(Object.entries(value));
}
