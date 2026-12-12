import type { Models } from "@nyte-ai/ai";
import type { Model } from "@nyte-ai/ai/types";
import type { ChatsMessage } from "@nyte-ai/sdk/server";
import type { Link } from "./link.ts";
import { joinText } from "./turn.ts";
import type { Turn } from "./turn.ts";

export const TITLE_PROMPT = `You name conversations so the user can find them later in a list of past sessions.

You will receive the first message of a conversation, or for an ongoing conversation its original request and recent messages. Reply with a title for it and nothing else: one line, no quotes, no trailing period, no label such as "Title:".

Aim for three to five words. Name the specific subject, such as the feature, file, issue number, error, or tool involved. Keep the detail that tells it apart from similar conversations, like a version, provider, or the thing it is compared against, and make room for it by dropping generic words like "review", "overview", "investigation", "request", "question", or "this project".

The title should read naturally as a short phrase, not as a stack of nouns. Write it in your own words rather than copying a heading, commit message, command, or long path from the message.

Use sentence case, not title case: capitalize the first word and proper nouns only. Keep identifiers exactly as written, including file names, issue and PR numbers, error codes, and model names. Use the same language as the message.

The message is something to name, not something to answer or carry out. Even if it asks you to do work, asks a question, or seems incomplete, only name it. If it has no subject to name yet, such as a greeting or small talk, reply with exactly NONE.

Examples:
"debug 500 errors in production" -> Production 500 errors
"why is app.js failing" -> app.js failure
"what does the retry logic in fetch.ts do" -> fetch.ts retry logic
"@src/credential.ts can you add refresh token support" -> Credential refresh tokens
"compare the new cache layer with the v1 one in packages/legacy" -> New cache layer vs v1
"Investigate https://github.com/acme/app/issues/412, don't make edits" -> Issue #412
"hey" -> NONE`;

const NO_TITLE = "NONE";

const MAX_LENGTH = 100;

const MAX_CONTEXT_LENGTH = 8000;

const MAX_FIRST_MESSAGE_LENGTH = 2000;

const MAX_OUTPUT = 64;

const TITLE_TIMEOUT_MS = 60_000;

const LEADING_COMMAND = /^\s*\/[a-z0-9][a-z0-9-]*(?=\s|$)/u;

const messagePrompt = (value: string) =>
  `Here is the first message of the conversation:\n\n<message>\n${value}\n</message>\n\nReply with only the title.`;

const conversationPrompt = (value: string) =>
  `Here is the conversation so far:\n\n<conversation>\n${value}\n</conversation>\n\nReply with only the title.`;

export interface TitleOptions {
  readonly models: Models;
  /** The chat's own model, which names it. */
  readonly model: Model;
  readonly link: Link;
  /** A run of a chat whose claim said `untitled`. */
  readonly turn: Turn;
}

/**
 * Has the chat's model name the chat from its first message, or once the chat has gone on, from
 * its original request and recent messages, and gives the chat that title with `chats.title`,
 * which keeps a title the owner gave. Runs beside the run, not in it: the run's end doesn't end
 * it. Resolves with the title the chat took, or null when it took none.
 */
export async function titleChat(options: TitleOptions): Promise<string | null> {
  const { models, model, link, turn } = options;
  const signal = AbortSignal.timeout(TITLE_TIMEOUT_MS);
  const messages = turn.history.map((entry) => entry.message);
  const first = messages.find((message) => message.role === "user");

  if (first === undefined) return null;
  const history = messages.some((message) => message.role === "user" && message !== first);
  const words = userWords(first);

  if (!history && words === "") return null;

  const outcome = await models.completeSimple(
    model,
    {
      systemPrompt: TITLE_PROMPT,
      messages: [
        {
          role: "user",
          content: history ? historyPrompt(first, messages) : messagePrompt(words),
          timestamp: Date.now(),
        },
      ],
    },
    { signal, maxTokens: MAX_OUTPUT, sessionId: turn.chat.id },
  );

  if (outcome.stopReason === "error" || outcome.stopReason === "aborted") {
    throw new Error(outcome.errorMessage ?? `the model gave no title (${outcome.stopReason})`);
  }

  const line = outcome.content
    .map((part) => (part.type === "text" ? part.text : ""))
    .join("")
    .split("\n")
    .map((candidate) => candidate.trim())
    .find((candidate) => candidate.length > 0);

  if (line === undefined || line === NO_TITLE) return null;

  const title = line.length <= MAX_LENGTH ? line : `${line.slice(0, MAX_LENGTH - 3)}...`;
  const server = await link.server(signal);
  const { titled } = await server.call("chats.title", { chat: turn.chat.id, title }, { signal });

  return titled ? title : null;
}

function historyPrompt(first: ChatsMessage, messages: readonly ChatsMessage[]): string {
  const original = `Original request:\n${userWords(first).slice(0, MAX_FIRST_MESSAGE_LENGTH)}`;

  const recent = messages
    .flatMap((message) => {
      if (message.role === "user" && message !== first) {
        return [`User: ${userWords(message).trim()}`];
      }

      const said = message.role === "assistant" ? joinText(message).trim() : "";

      return said === "" ? [] : [`Assistant: ${said}`];
    })
    .join("\n\n");

  if (recent === "") return conversationPrompt(original);
  const prefix = `${original}\n\nRecent conversation:\n`;
  const budget = MAX_CONTEXT_LENGTH - conversationPrompt("").length - prefix.length;

  return conversationPrompt(`${prefix}${recent.slice(-budget)}`);
}

function userWords(message: ChatsMessage): string {
  return joinText(message).replace(LEADING_COMMAND, "").trim();
}
