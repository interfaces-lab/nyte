// WARNING: the Live Activity's entry imports this, so it must stay free of React Native and app modules.
import { chatPath, hostPath } from "./host-path.ts";
import type { AskKind, WorkProps } from "./work-props.ts";

const STORY_ROWS = 2;

export type StoryKind = "needsYou" | "working";

export interface StoryRow {
  readonly key: string;
  readonly title: string;
  /** What a waiting chat waits for. */
  readonly detail: string | undefined;
  /** When a working chat's run was queued, in milliseconds, for its clock. */
  readonly since: number | undefined;
  readonly link: string;
}

/**
 * What the Live Activity says, the same at every size: the compact count is the headline, and the
 * rows are the chats behind it.
 */
export interface Story {
  readonly kind: StoryKind;
  readonly headline: string;
  readonly compact: string;
  /** What follows the headline, such as "+1 more · +2 working". */
  readonly rest: string;
  readonly rows: readonly StoryRow[];
  /** When the one working chat's run was queued, in milliseconds, for a running clock. */
  readonly clock: number | undefined;
  /** Where a tap outside the rows goes: the server's chats. */
  readonly link: string;
}

const ASKS: Record<AskKind, string> = {
  question: "Needs your answer",
  permission: "Needs your approval",
  secret: "Needs a secret",
  auth: "Needs you to sign in",
};

/** The story of `props`, or undefined when nothing runs or waits. */
export function tellStory(props: WorkProps): Story | undefined {
  const { server, waiting, working, waitingCount, workingCount } = props;
  const link = hostPath(server);

  if (waitingCount > 0) {
    return {
      kind: "needsYou",
      headline: waitingCount === 1 ? "1 needs you" : `${String(waitingCount)} need you`,
      compact: String(waitingCount),
      rest: [
        overflowLabel(waitingCount),
        workingCount > 0 ? `+${String(workingCount)} working` : "",
      ]
        .filter((part) => part !== "")
        .join(" \u00B7 "),
      rows: waiting.slice(0, STORY_ROWS).map(({ chat, title, kind }) => ({
        key: chat,
        title,
        detail: kind === undefined ? undefined : ASKS[kind],
        since: undefined,
        link: chatPath(server, chat),
      })),
      clock: undefined,
      link,
    };
  }

  if (workingCount === 0) return undefined;
  const solo = workingCount === 1 ? working[0] : undefined;

  return {
    kind: "working",
    headline: workingCount === 1 ? "Working" : `${String(workingCount)} working`,
    compact: String(workingCount),
    rest: overflowLabel(workingCount),
    rows: working.slice(0, STORY_ROWS).map(({ chat, title, since }) => ({
      key: chat,
      title,
      detail: undefined,
      since: since === undefined ? undefined : since * 1000,
      link: chatPath(server, chat),
    })),
    clock: solo?.since === undefined ? undefined : solo.since * 1000,
    link,
  };
}

function overflowLabel(count: number): string {
  return count > STORY_ROWS ? `+${String(count - STORY_ROWS)} more` : "";
}
