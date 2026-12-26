import type { ChatsEntry, IdEntry } from "@nyte-ai/sdk/server";
import { buildAgentPrompt } from "../agents/prompt.ts";
import type { AgentPrompt } from "../agents/prompt.ts";
import { nonEmpty, parseJson } from "../read.ts";
import { userEntriesForTurn } from "../turn.ts";
import type { Turn } from "../turn.ts";
import { GO_ON, NOT_SEEN } from "./handoff.ts";

const WRITE_TIMEOUT_MS = 5000;

/** What of the owner's messages an agent was given in a run, kept with the chat so that it outlives the run and the engine. */
export interface Given {
  /** The run to go on with: one that was cut off before any agent was given its message starts as if it never had been. */
  readonly turn: Turn;
  /** The messages no agent was given of a run that was cut off later on. They aren't in the turn's history. */
  readonly waiting: readonly ChatsEntry[];
  /** Call before an agent is sent the message. It rejects when that can't be noted, and then the message mustn't go out. */
  give(entry: IdEntry | undefined): Promise<void>;
  /** The agent never got what was given last. */
  takeBack(): Promise<void>;
}

export async function trackGiven(
  turn: Turn,
  following: boolean,
  signal: AbortSignal,
): Promise<Given> {
  const name = `given/${turn.chat.id}`;
  const noted =
    turn.cutOff === true
      ? parseJson((await turn.readBlob(name, signal).catch(() => undefined)) ?? "")
      : undefined;
  const known = noted?.["run"] === turn.run;
  let last = known
    ? nonEmpty(noted["entry"])
    : following || turn.cutOff === true
      ? turn.history.at(-1)?.id
      : undefined;
  let before: { readonly entry: string | undefined } | undefined;
  let written = Promise.resolve();

  const write = (entry: string | undefined): Promise<void> => {
    last = entry;
    written = written
      .catch(() => undefined)
      .then(() =>
        turn.writeBlob(
          name,
          JSON.stringify({ run: turn.run, entry }),
          AbortSignal.timeout(WRITE_TIMEOUT_MS),
        ),
      );

    return written;
  };

  // WARNING: written before the agent starts, since nothing can be written once the engine is gone. Without a note, as an older engine leaves a run, the agent may have had every message.
  if (turn.cutOff !== true) await write(last).catch(() => undefined);
  const seen = turn.history.findLastIndex((entry) => entry.id === last);
  const waiting =
    known && last !== undefined
      ? turn.history
          .slice(seen + 1)
          .filter((entry) => entry.run === turn.run && entry.message.role === "user")
      : [];

  return {
    turn:
      known && last === undefined
        ? { ...turn, cutOff: false }
        : { ...turn, history: turn.history.filter((entry) => !waiting.includes(entry)) },
    waiting,
    give(entry) {
      before = { entry: last };

      return write(entry ?? last);
    },
    async takeBack() {
      if (before === undefined) return;
      const { entry } = before;

      before = undefined;
      await write(entry).catch(() => undefined);
    },
  };
}

/** What a run starts the agent with. */
export async function readStart(
  asked: Turn,
  waiting: readonly ChatsEntry[],
  images: boolean,
): Promise<AgentPrompt> {
  if (asked.cutOff !== true) return buildAgentPrompt(userEntriesForTurn(asked), asked, { images });
  if (waiting.length === 0) return { text: GO_ON, images: [] };
  const unseen = await buildAgentPrompt(waiting, asked, { images });

  return { ...unseen, text: [GO_ON, NOT_SEEN, unseen.text].join("\n\n") };
}
