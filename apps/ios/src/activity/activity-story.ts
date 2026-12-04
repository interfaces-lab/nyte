import { asId } from "@nyte-ai/schema";
import type { SessionInfo } from "@nyte-ai/sdk";
import type { HostAddress } from "../computers/connection.ts";
import { liveRun } from "../chat/view-helpers.ts";
import { rowStatus } from "../inbox/sessions.ts";
import type { Attention } from "./attention.ts";

/** How many chats the activity lists under its headline. */
export const STORY_ROWS = 2;

export type StoryKind = "needsYou" | "working";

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
  readonly chats: readonly SessionInfo[];
  /** When the one working chat's run started, for a running clock. */
  readonly clock: number | undefined;
  readonly host: HostAddress | undefined;
  /** When the content stops being live; clocks end there. */
  readonly staleAt: number | undefined;
}

/** The story of `attention` on `host`, or undefined when nothing runs or waits. */
export function tellStory(
  attention: Attention,
  host: HostAddress | undefined,
  staleAt: number | undefined,
): Story | undefined {
  const { waiting, running } = attention;

  if (waiting.length > 0) {
    return {
      kind: "needsYou",
      headline: waiting.length === 1 ? "1 needs you" : `${String(waiting.length)} need you`,
      compact: String(waiting.length),
      rest: [
        overflowLabel(waiting.length),
        running.length > 0 ? `+${String(running.length)} working` : "",
      ]
        .filter((part) => part !== "")
        .join(" \u00B7 "),
      chats: waiting.slice(0, STORY_ROWS),
      clock: undefined,
      host,
      staleAt,
    };
  }

  if (running.length === 0) return undefined;

  const solo = running.length === 1 ? running[0] : undefined;

  return {
    kind: "working",
    headline: running.length === 1 ? "Working" : `${String(running.length)} working`,
    compact: String(running.length),
    rest: overflowLabel(running.length),
    chats: running.slice(0, STORY_ROWS),
    clock: solo === undefined ? undefined : liveRun(solo)?.startedAt,
    host,
    staleAt,
  };
}

/** A key that changes whenever what the activity shows for `attention` changes. */
export function attentionKey(attention: Attention): string {
  return [
    ...attention.waiting.map((session) => `needsYou:${sessionKey(session)}`),
    ...attention.running.map((session) => `working:${sessionKey(session)}`),
  ].join(",");
}

export function chatTitle(session: SessionInfo): string {
  return session.name || "New chat";
}

/** One made-up chat, working or waiting, for the development menu's activity previews. */
export function previewAttention(kind: StoryKind): Attention {
  const startedAt = Date.now() - 60_000;
  const main = asId<"head">("main");

  const run = {
    id: asId<"run">("preview"),
    head: main,
    startedAt,
    attempt: 1,
    configuration: {
      kind: "exact",
      model: { provider: "preview", id: "preview" },
      thinking: "off",
      agent: null,
      settings: {},
      settingsVersion: "preview",
    },
    origin: { kind: "continuation", from: "wake" },
  } as const;

  const session = {
    id: asId<"session">("preview"),
    name: "Live Activity preview",
    parent: null,
    call: null,
    workspace: asId<"workspace">("preview"),
    activation: { kind: "active" },
    createdAt: startedAt,
    lastActivityAt: startedAt,
    pinned: false,
    archived: false,
    heads: [
      {
        name: main,
        tip: { kind: "start" },
        stack: null,
        unread: false,
        background: { working: 0, waiting: 0 },
        execution:
          kind === "working"
            ? { kind: "live", run, phase: "responding", stopping: false }
            : { kind: "waiting", run, on: { kind: "part", part: asId<"part">("preview") } },
      },
    ],
  } satisfies SessionInfo;

  return kind === "working"
    ? { waiting: [], running: [session] }
    : { waiting: [session], running: [] };
}

function overflowLabel(count: number): string {
  return count > STORY_ROWS ? `+${String(count - STORY_ROWS)} more` : "";
}

function sessionKey(session: SessionInfo): string {
  return `${session.id}:${chatTitle(session)}:${rowStatus(session)}:${String(liveRun(session)?.startedAt)}`;
}
