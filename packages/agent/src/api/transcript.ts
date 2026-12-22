import type { ChatsEntry, ChatsMessage, ChatsPart } from "@nyte-ai/sdk/server";
import { writeHistory } from "../harness/handoff.ts";
import { readMessage } from "../history.ts";
import { parseJson, str } from "../read.ts";
import { joinText } from "../turn.ts";
import type { Turn } from "../turn.ts";
import { NO_USAGE } from "./types.ts";
import type {
  AssistantMessage,
  Message,
  ModelRequest,
  ToolResultMessage,
  UserMessage,
} from "./types.ts";

const NO_TITLE = "NONE";
const MAX_TITLE_LENGTH = 100;
const MAX_TITLE_CONTEXT = 8000;
const MAX_FIRST_MESSAGE = 2000;
const MAX_TITLE_OUTPUT = 64;
const TITLE_TIMEOUT_MS = 60_000;
const KEEP_RESULT_CHARS = 72_000;
const SHORT_RESULT_CHARS = 1000;
const CLEARED_RESULT =
  "[Old output, cleared to save context. Look it up again if you still need it.]";
const CLEARABLE_TOOLS: ReadonlySet<string | undefined> = new Set([
  "browser",
  "codemode",
  "read",
  "shell",
  "web_fetch",
  "web_search",
]);
const INSTRUCTIONS_FILE_PATTERN = /\b(?:SKILL|AGENTS|CLAUDE)\.md\b/u;
const LEADING_COMMAND_PATTERN = /^\s*\/[a-z0-9][a-z0-9-]*(?=\s|$)/u;

const TITLE_PROMPT = `You name conversations so the user can find them later in a list of past sessions.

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

function messagePrompt(value: string): string {
  return `Here is the first message of the conversation:\n\n<message>\n${value}\n</message>\n\nReply with only the title.`;
}

function conversationPrompt(value: string): string {
  return `Here is the conversation so far:\n\n<conversation>\n${value}\n</conversation>\n\nReply with only the title.`;
}

function decodePartMetadata(raw: string | undefined) {
  const parsed = raw ? parseJson(raw) : undefined;
  const provider = str(parsed?.["provider"]);
  const api = str(parsed?.["api"]);
  const model = str(parsed?.["model"]);
  if (provider === undefined || api === undefined || model === undefined) return undefined;
  return {
    provider,
    api,
    model,
    signature: str(parsed?.["signature"]),
    redacted: parsed?.["redacted"] === true ? true : undefined,
  };
}

export function toChatsParts(message: AssistantMessage): ChatsPart[] {
  const origin = { provider: message.provider, api: message.api, model: message.model };
  let originRecorded = false;
  const encodeMetadata = (signature?: string, redacted?: boolean): string | undefined => {
    if (signature === undefined && redacted === undefined && originRecorded) return undefined;
    originRecorded = true;
    return JSON.stringify({ ...origin, signature, redacted });
  };
  return message.content.flatMap((part): ChatsPart[] => {
    if (part.type === "tool_call") {
      return [
        {
          type: "tool_call",
          id: part.id,
          name: part.name,
          input: part.input,
          signature: encodeMetadata(part.signature),
        },
      ];
    }
    if (part.type === "thinking") {
      return [
        {
          type: "thinking",
          text: part.text,
          signature: encodeMetadata(part.signature, part.redacted),
        },
      ];
    }
    return part.text === ""
      ? []
      : [{ type: "text", text: part.text, signature: encodeMetadata(part.signature) }];
  });
}

export function summaryMessage(summary: string): UserMessage {
  return {
    role: "user",
    content: [
      {
        type: "text",
        text: `The conversation before this point was summarized to fit the context window. Go on from this summary of it:\n\n${summary}`,
      },
    ],
  };
}

export async function buildTranscript(
  history: readonly ChatsEntry[],
  turn: Pick<Turn, "attachment">,
  cacheLifetimeMs: number,
): Promise<Message[]> {
  const entries = inCallOrder(history);
  const cleared = clearedAtColdStart(entries, cacheLifetimeMs);
  return Promise.all(
    entries.map(async ({ message }, index): Promise<Message> => {
      if (message.role === "compaction") return summaryMessage(joinText(message));
      if (message.role === "user") return toUserMessage(message, turn);
      if (message.role === "tool") {
        return toToolResultMessage(
          cleared.calls.has(message.call)
            ? { ...message, parts: [{ type: "text", text: CLEARED_RESULT }] }
            : message,
          turn,
        );
      }
      const answered = toAssistantMessage(message);
      if (index >= cleared.before) return answered;
      // WARNING: Anthropic refuses a thinking block once anything before it has changed, so thinking goes with the results that were cleared. OpenAI refuses an item whose ID names reasoning that isn't sent, and signatures hold those IDs, so they go too.
      return {
        ...answered,
        content: answered.content.flatMap((part) =>
          part.type === "thinking" ? [] : [{ ...part, signature: undefined }],
        ),
      };
    }),
  );
}

// WARNING: The server keeps parallel results in the order they finished, but the loop sent them in the order they were called. Sending any other order misses the prompt cache, and Anthropic drops all the thinking after it.
function inCallOrder(entries: readonly ChatsEntry[]): ChatsEntry[] {
  const places = new Map(
    entries.flatMap(({ message: { parts } }, index) =>
      parts.flatMap((part, nth) =>
        part.type === "tool_call" ? [[part.id, index + (nth + 1) / (parts.length + 1)]] : [],
      ),
    ) satisfies [string | undefined, number][],
  );
  return entries
    .map((entry, index) => ({ entry, place: places.get(entry.message.call) ?? index }))
    .toSorted((left, right) => left.place - right.place)
    .map(({ entry }) => entry);
}

// WARNING: Changing what was sent before loses the prompt cache after it, so a chat is only shortened where a run began with the cache already expired. The entries alone decide it, so every later run sends the same start.
function clearedAtColdStart(
  entries: readonly ChatsEntry[],
  cacheLifetimeMs: number,
): { readonly before: number; readonly calls: ReadonlySet<string | undefined> } {
  const before = entries.findLastIndex((entry, index) => {
    const previous = entries[index - 1];
    return (
      previous !== undefined &&
      previous.run !== entry.run &&
      Date.parse(entry.created_at) - Date.parse(previous.created_at) > cacheLifetimeMs
    );
  });
  const calls = new Set<string | undefined>();
  let kept = 0;
  for (const { message } of entries.slice(0, Math.max(before, 0)).toReversed()) {
    for (const part of message.parts) {
      if (INSTRUCTIONS_FILE_PATTERN.test(JSON.stringify(part.input))) calls.delete(part.id);
    }
    if (!CLEARABLE_TOOLS.has(message.name)) continue;
    const size = joinText(message).length;
    if (size <= SHORT_RESULT_CHARS) continue;
    kept += size;
    if (kept > KEEP_RESULT_CHARS) calls.add(message.call);
  }
  return { before: calls.size === 0 ? 0 : before, calls };
}

export function extractSteeredUserMessages(
  entries: readonly ChatsEntry[],
  turn: Pick<Turn, "attachment">,
): Promise<UserMessage[]> {
  return Promise.all(
    entries
      .filter((entry) => entry.message.role === "user")
      .map((entry) => toUserMessage(entry.message, turn)),
  );
}

export async function toToolResultMessage(
  message: ChatsMessage,
  turn: Pick<Turn, "attachment">,
): Promise<ToolResultMessage> {
  const content = await readMessage(message, turn, { images: true });
  return {
    role: "tool",
    call: message.call ?? "",
    name: message.name ?? "",
    content: content.length === 0 ? [{ type: "text", text: "" }] : content,
    failed: message.outcome !== "ok",
  };
}

async function toUserMessage(
  message: ChatsMessage,
  turn: Pick<Turn, "attachment">,
): Promise<UserMessage> {
  return { role: "user", content: await readMessage(message, turn, { images: true }) };
}

function toAssistantMessage(message: ChatsMessage): AssistantMessage {
  const metadataByPart = message.parts.map((part) => decodePartMetadata(part.signature));
  const origin = metadataByPart.find((metadata) => metadata !== undefined);
  const content = message.parts.map((part, index): AssistantMessage["content"][number] => {
    const metadata = metadataByPart[index];
    if (part.type === "tool_call") {
      return {
        type: "tool_call",
        id: part.id ?? "",
        name: part.name ?? "",
        input: part.input ?? {},
        signature: metadata?.signature,
      };
    }
    if (part.type === "thinking") {
      return {
        type: "thinking",
        text: part.text ?? "",
        signature: metadata?.signature,
        redacted: metadata?.redacted,
      };
    }
    return { type: "text", text: part.text ?? "", signature: metadata?.signature };
  });
  return {
    role: "assistant",
    content,
    provider: origin?.provider ?? "unknown",
    api: origin?.api ?? "unknown",
    model: origin?.model ?? "unknown",
    usage: NO_USAGE,
    stop: "stop",
  };
}

function stripLeadingCommand(message: ChatsMessage): string {
  return joinText(message).replace(LEADING_COMMAND_PATTERN, "").trim();
}

function historyPrompt(first: ChatsMessage, messages: readonly ChatsMessage[]): string {
  const original = `Original request:\n${stripLeadingCommand(first).slice(0, MAX_FIRST_MESSAGE)}`;
  const prefix = `${original}\n\nRecent conversation:\n`;
  const { text: recent } = writeHistory(
    messages.flatMap((message) =>
      message === first || (message.role !== "user" && message.role !== "assistant")
        ? []
        : [{ ...message, parts: message.parts.filter((part) => part.type === "text") }],
    ),
    MAX_TITLE_CONTEXT - conversationPrompt("").length - prefix.length,
  );
  return conversationPrompt(recent === "" ? original : `${prefix}${recent}`);
}

export async function titleChat(
  turn: Pick<Turn, "history" | "setTitle">,
  complete: (
    request: Pick<ModelRequest, "system" | "messages" | "maxTokens">,
    signal: AbortSignal,
  ) => Promise<string>,
): Promise<void> {
  const signal = AbortSignal.timeout(TITLE_TIMEOUT_MS);
  const messages = turn.history.map((entry) => entry.message);
  const first = messages.find((message) => message.role === "user");
  if (first === undefined) return;
  const hasMultipleUserMessages = messages.some(
    (message) => message.role === "user" && message !== first,
  );
  const firstText = stripLeadingCommand(first);
  if (!hasMultipleUserMessages && firstText === "") return;
  const written = await complete(
    {
      system: TITLE_PROMPT,
      messages: [
        {
          role: "user",
          content: [
            {
              type: "text",
              text: hasMultipleUserMessages
                ? historyPrompt(first, messages)
                : messagePrompt(firstText),
            },
          ],
        },
      ],
      maxTokens: MAX_TITLE_OUTPUT,
    },
    signal,
  );
  const line = written
    .split("\n")
    .map((candidate) => candidate.trim())
    .find((candidate) => candidate.length > 0);
  if (line === undefined || line === NO_TITLE) return;
  const title =
    line.length <= MAX_TITLE_LENGTH ? line : `${line.slice(0, MAX_TITLE_LENGTH - 3)}...`;
  await turn.setTitle(title, signal);
}
