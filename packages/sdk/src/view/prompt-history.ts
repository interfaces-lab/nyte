import type { Connection } from "../connect/index.ts";
import type { ChatsTurn, IdChat, IdEntry } from "../server/client.ts";
import { messageSource } from "./transcript-turns.ts";

const RECALLED_PROMPTS = 10;

export type RecallDirection = "older" | "newer";

export interface PromptHistory {
  readonly prompts: readonly string[];
  readonly rest: readonly ChatsTurn[];
  readonly before: IdEntry | null;
}

interface PromptPage {
  readonly turns: readonly ChatsTurn[];
  readonly earlier?: IdEntry;
}

export interface PromptReader {
  readonly page: (before: IdEntry) => Promise<PromptPage>;
  readonly whole: (entry: IdEntry) => Promise<string>;
}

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

export const NO_PROMPTS: PromptHistory = { prompts: [], rest: [], before: null };

export function loadedPrompts(view: PromptPage | undefined): PromptHistory {
  return view === undefined ? NO_PROMPTS : morePrompts(NO_PROMPTS, view);
}

export function morePrompts(history: PromptHistory, page: PromptPage): PromptHistory {
  return taken({
    prompts: history.prompts,
    rest: [...history.rest, ...page.turns.toReversed()],
    before: page.earlier ?? null,
  });
}

export function hasMore(history: PromptHistory): boolean {
  return history.rest.length > 0 || history.before !== null;
}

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
