import type { Head, MessageId, SessionView } from "@nyte-ai/sdk";
import { contentDraftText } from "../../references/message-references.ts";

const RECALLED_PROMPTS = 10;

export type RecallDirection = "older" | "newer";

export interface PromptHistory {
  readonly prompts: readonly string[];
  readonly before: MessageId | null;
}

type PromptPage = Pick<SessionView, "messages" | "leadingPrompt" | "turns">;

export function loadedPrompts(view: PromptPage | undefined): PromptHistory {
  return view === undefined
    ? { prompts: [], before: null }
    : morePrompts({ prompts: [], before: null }, view);
}

export async function readPrompts(
  head: Pick<Head, "history">,
  history: PromptHistory,
  count: number,
): Promise<PromptHistory> {
  if (history.before === null || history.prompts.length >= count) return history;
  const page = await head.history({ before: history.before, limit: RECALLED_PROMPTS });

  return readPrompts(head, morePrompts(history, page), count);
}

function morePrompts(history: PromptHistory, page: PromptPage): PromptHistory {
  const leading = page.leadingPrompt;
  const turnPrompts = new Set(page.turns.map((turn) => turn.prompt));

  const earlier = (leading === null ? page.messages : [leading, ...page.messages]).flatMap(
    (message) => {
      if (
        message.kind !== "user" ||
        message.source.kind !== "user" ||
        !turnPrompts.has(message.id)
      ) {
        return [];
      }
      const prompt = contentDraftText(message.content);

      return prompt === "" ? [] : [prompt];
    },
  );

  const prompts = [...history.prompts, ...earlier.toReversed()].slice(0, RECALLED_PROMPTS);
  const first = leading ?? page.messages[0];

  return {
    prompts,
    before: prompts.length === RECALLED_PROMPTS || first === undefined ? null : first.id,
  };
}
