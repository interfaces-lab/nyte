import type { DynamicLiveActivityProps } from "@use-voltra/ios";

// WARNING: the Live Activity's entry imports this, so it must stay free of React Native and app modules.

/**
 * The Dynamic Live Activity the app drives. Its id names the ActivityKit attributes type, so
 * renaming it strands every build.
 */
export const WORK_ACTIVITY = "nyte_work";

/**
 * The name of a server's Live Activity, its static `name` attribute. Each paired server has its
 * own, so two Macs never draw over each other's.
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
 * What the Live Activity shows: up to three chats of each kind, with the counts of all of them.
 */
export interface WorkProps {
  /** The server's id, as `server.version` reports it; links open the chats on it. */
  readonly server: string;
  readonly waiting: readonly WaitingChat[];
  readonly working: readonly WorkingChat[];
  readonly waitingCount: number;
  readonly workingCount: number;
}

/** How many chats of each kind the app puts in the props. */
export const GLANCED = 3;

/** The props as ActivityKit's content state carries them, omitting undefined fields. */
export function workPropsJson(props: WorkProps): DynamicLiveActivityProps {
  return {
    server: props.server,
    waiting: props.waiting.map(({ chat, title, kind }): DynamicLiveActivityProps =>
      kind === undefined ? { chat, title } : { chat, title, kind },
    ),
    working: props.working.map(({ chat, title, since }): DynamicLiveActivityProps =>
      since === undefined ? { chat, title } : { chat, title, since },
    ),
    waitingCount: props.waitingCount,
    workingCount: props.workingCount,
  };
}
