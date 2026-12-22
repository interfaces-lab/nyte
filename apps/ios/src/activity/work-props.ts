import type { DynamicLiveActivityProps } from "@use-voltra/ios";

// WARNING: the Live Activity's entry imports this, so it must stay free of React Native and app modules.

/**
 * The Dynamic Live Activity the app drives. Its id names the ActivityKit attributes type, so
 * renaming it strands every build.
 */
export const WORK_ACTIVITY = "nyte_work";

export function workActivityName(server: string): string {
  return `nyte-work-${server}`;
}

export type AskKind = "permission" | "question" | "auth" | "secret";

export interface WaitingChat {
  readonly chat: string;
  readonly title: string;
  readonly kind: AskKind | undefined;
}

export interface WorkingChat {
  readonly chat: string;
  readonly title: string;
  readonly since: number | undefined;
}

export interface WorkProps {
  readonly server: string;
  readonly waiting: readonly WaitingChat[];
  readonly working: readonly WorkingChat[];
  readonly waitingCount: number;
  readonly workingCount: number;
}

export const GLANCED = 3;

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
