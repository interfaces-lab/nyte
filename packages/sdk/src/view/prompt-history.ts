import type { Connection } from "../connect/index.ts";
import type { ChatsTurn, IdChat, IdEntry } from "../server/client.ts";
import { messageSource } from "./transcript-turns.ts";

const RECALLED_PROMPTS = 10;

/** Which way a recall walks through earlier prompts. */
export type RecallDirection = "older" | "newer";

/**
 * The chat's last prompts the person wrote, newest first. A turn is a prompt when it starts its
 * run: a steer joins the run before it. `rest` holds turns read but not yet taken, newest first;
 * the oldest of them waits for its older neighbour, and a clipped one for its whole text.
 */
export interface PromptHistory {
  readonly prompts: readonly string[];
  readonly rest: readonly ChatsTurn[];
  readonly before: IdEntry | null;
}

interface PromptPage {
  readonly turns: readonly ChatsTurn[];
  readonly earlier?: IdEntry;
}

/** How {@linkcode readPrompts} reads a chat's turns; see {@linkcode promptReader}. */
export interface PromptReader {
  readonly page: (before: IdEntry) => Promise<PromptPage>;
  readonly whole: (entry: IdEntry) => Promise<string>;
}

/**
 * A {@linkcode PromptReader} over a connection: `turns.list` pages and `entries.read` for a clipped
 * prompt.
 */
export function promptReader(connection: Connection, chat: IdChat): PromptReader {
  return {
    page: (before) => connection.call("turns.list", { chat, before }),
    whole: async (entry) =>
      (await connection.call("entries.read", { chat, entry })).entry.message.parts
        .filter((part) => part.type === "text")
        .map((part) => part.text ?? "")
        .join("\n"),
  };
}

/** A {@linkcode PromptHistory} with nothing read. */
export const NO_PROMPTS: PromptHistory = { prompts: [], rest: [], before: null };

/** The prompts in the turns already watched, or {@linkcode NO_PROMPTS}. */
export function loadedPrompts(view: PromptPage | undefined): PromptHistory {
  return view === undefined ? NO_PROMPTS : morePrompts(NO_PROMPTS, view);
}

/** Adds an older page of turns to the history. */
export function morePrompts(history: PromptHistory, page: PromptPage): PromptHistory {
  return taken({
    prompts: history.prompts,
    rest: [...history.rest, ...page.turns.toReversed()],
    before: page.earlier ?? null,
  });
}

/** Whether older prompts may be left to read. */
export function hasMore(history: PromptHistory): boolean {
  return history.rest.length > 0 || history.before !== null;
}

/** Reads older turns until the history holds `count` prompts or none are left. */
export async function readPrompts(
  reader: PromptReader,
  history: PromptHistory,
  count: number,
): Promise<PromptHistory> {
  if (!hasMore(history) || history.prompts.length >= count) return history;
  const [turn] = history.rest;

  if (turn !== undefined && (history.rest.length > 1 || history.before === null)) {
    const text = await reader.whole(turn.id);

    return readPrompts(
      reader,
      taken({
        ...history,
        prompts: withPrompt(history.prompts, text),
        rest: history.rest.slice(1),
      }),
      count,
    );
  }

  if (history.before === null) return history;
  const page = await reader.page(history.before);

  return readPrompts(reader, morePrompts(history, page), count);
}

function withPrompt(prompts: readonly string[], text: string): readonly string[] {
  return text === "" ? prompts : [...prompts, text];
}

function taken(history: PromptHistory): PromptHistory {
  let { prompts, rest } = history;

  while (prompts.length < RECALLED_PROMPTS) {
    const [turn, older] = rest;

    if (turn === undefined || (older === undefined && history.before !== null)) break;
    const prompt =
      messageSource(turn).kind === "owner" && (older === undefined || older.run !== turn.run);

    if (prompt && turn.clipped !== undefined) break;
    rest = rest.slice(1);

    if (prompt) prompts = withPrompt(prompts, turn.text ?? "");
  }

  return prompts.length === RECALLED_PROMPTS
    ? { prompts, rest: [], before: null }
    : { prompts, rest, before: history.before };
}
