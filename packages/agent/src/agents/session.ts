import type { ChatsEntry, IdChat, IdEntry } from "@nyte-ai/sdk/server";
import type { Link } from "../link.ts";
import { joinText } from "../turn.ts";
import type { Turn } from "../turn.ts";

/** Where an agent's session of one chat stands, kept so a later turn can go on in it. */
export interface Checkpoint {
  /** The agent's own ID of the session. */
  readonly session: string;
  /** The folder the session works in. A session is never resumed in another. */
  readonly cwd: string;
  /** The chat's latest entry the session has seen. */
  readonly lastEntry?: IdEntry;
  /** True when the session must not be resumed, as after a stop that may have cut it mid-step. */
  readonly broken?: boolean;
}

export interface Checkpoints {
  read(chat: IdChat, signal?: AbortSignal): Promise<Checkpoint | undefined>;
  /** Never rejects: a checkpoint that can't be written costs a replay, not the turn. */
  write(chat: IdChat, checkpoint: Checkpoint): Promise<void>;
}

/**
 * The checkpoints of one provider's sessions, in the server's store. A checkpoint is kept under
 * its provider and its chat, so a chat that changes its agent starts a session with the new one
 * and never resumes another agent's.
 */
export function checkpoints(link: Link | undefined, provider: string): Checkpoints {
  const name = (chat: IdChat): string => `sessions/${provider}/${chat}`;

  return {
    async read(chat, signal) {
      if (link === undefined) return undefined;

      try {
        const server = await link.server(signal);
        const blob = await server.call("blobs.read", { name: name(chat) }, { signal });

        if (blob.value === undefined) return undefined;
        const kept: unknown = JSON.parse(blob.value);

        if (typeof kept !== "object" || kept === null) return undefined;
        const session = "session" in kept ? kept.session : undefined;
        const cwd = "cwd" in kept ? kept.cwd : undefined;
        const lastEntry = "lastEntry" in kept ? kept.lastEntry : undefined;

        if (typeof session !== "string" || session === "" || typeof cwd !== "string") {
          return undefined;
        }

        return {
          session,
          cwd,
          lastEntry: typeof lastEntry === "string" ? lastEntry : undefined,
          broken: "broken" in kept && kept.broken === true ? true : undefined,
        };
      } catch {
        return undefined;
      }
    },

    async write(chat, checkpoint) {
      if (link === undefined) return;

      try {
        const server = await link.server();

        await server.call("blobs.write", { name: name(chat), value: JSON.stringify(checkpoint) });
      } catch {}
    },
  };
}

/**
 * Whether a session that last saw `lastEntry` has seen everything before this run's input, so
 * the run can go on in it. A chat that was edited, moved to an earlier entry or answered by
 * another engine since has not.
 */
export function continuesFrom(turn: Turn, lastEntry: IdEntry | undefined): boolean {
  if (lastEntry === undefined) return false;
  const input = turn.history.findLastIndex((entry) => entry.id === turn.input);

  return input > 0 && turn.history[input - 1]?.id === lastEntry;
}

const TOOL_RESULT_CHARACTERS = 1000;

/**
 * The chat before this run's input as text, for a session that hasn't seen it, or undefined when
 * there is nothing before it. `turn.history` starts at the chat's latest compaction, whose summary
 * stands for everything earlier.
 */
export function replay(turn: Turn): string | undefined {
  const input = turn.history.findLastIndex((entry) => entry.id === turn.input);
  const lines = said(input > 0 ? turn.history.slice(0, input) : []);

  if (lines.length === 0) return undefined;

  return [
    "This conversation started in another session. What was said so far, for you to go on from:",
    ...lines,
    "End of the earlier conversation. The user's next message follows.",
  ].join("\n\n");
}

/**
 * The whole of the run's history as text, for an agent asked to summarize the chat: a compaction
 * run answers no message, so there is no input to stop before.
 */
export function wholeChat(turn: Turn): string {
  return said(turn.history).join("\n\n");
}

function said(entries: readonly ChatsEntry[]): string[] {
  return entries.flatMap((entry) => replayLine(entry));
}

function replayLine(entry: ChatsEntry): string[] {
  const { message } = entry;
  const text = joinText(message).trim();

  if (message.role === "tool") {
    const cut = text.length > TOOL_RESULT_CHARACTERS ? "… [cut]" : "";

    return text === ""
      ? []
      : [`Result of ${message.name ?? "a tool"}: ${text.slice(0, TOOL_RESULT_CHARACTERS)}${cut}`];
  }

  if (message.role === "compaction") {
    return text === "" ? [] : [`Summary of what came before: ${text}`];
  }

  const calls = message.parts.flatMap((part) =>
    part.type === "tool_call"
      ? [`Assistant called ${part.name ?? "a tool"}: ${JSON.stringify(part.input ?? {})}`]
      : [],
  );
  const said = text === "" ? [] : [`${message.role === "user" ? "User" : "Assistant"}: ${text}`];

  return [...said, ...calls];
}
