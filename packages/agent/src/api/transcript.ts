import { ServerError } from "@nyte-ai/sdk/server";
import type { ChatsEntry, ChatsMessage, ChatsPart } from "@nyte-ai/sdk/server";
import { parseJson, str } from "../read.ts";
import { joinText } from "../turn.ts";
import type { Turn } from "../turn.ts";
import { NO_USAGE } from "./types.ts";
import type {
  AssistantMessage,
  ImagePart,
  Message,
  ModelRequest,
  TextPart,
  ToolResultMessage,
  UserMessage,
} from "./types.ts";

const IMAGE_TYPES: ReadonlySet<string> = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
]);
const UNREADABLE_ATTACHMENT_CODES: ReadonlySet<string> = new Set(["not_found", "bad_request"]);
const MAX_TOOL_RESULT_CHARS = 2000;
const NO_TITLE = "NONE";
const MAX_TITLE_LENGTH = 100;
const MAX_TITLE_CONTEXT = 8000;
const MAX_FIRST_MESSAGE = 2000;
const MAX_TITLE_OUTPUT = 64;
const TITLE_TIMEOUT_MS = 60_000;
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

export function buildTranscript(
  entries: readonly ChatsEntry[],
  turn: Pick<Turn, "attachment">,
): Promise<Message[]> {
  const lastCompactionIndex = entries.findLastIndex((entry) => entry.message.role === "compaction");
  return Promise.all(
    entries.slice(Math.max(lastCompactionIndex, 0)).map(async ({ message }): Promise<Message> => {
      if (message.role === "compaction") return summaryMessage(joinText(message));
      if (message.role === "assistant") return toAssistantMessage(message);
      if (message.role === "tool") return toToolResultMessage(message, turn);
      return toUserMessage(message, turn);
    }),
  );
}

function renderContentAsText(content: readonly (TextPart | ImagePart)[]): string {
  return content.map((part) => (part.type === "text" ? part.text : "[image]")).join("");
}

export function formatTranscriptForSummary(
  transcript: readonly Message[],
  maxCharacters: number,
): string {
  const lines = transcript.flatMap((message): string[] => {
    if (message.role === "user") return [`User: ${renderContentAsText(message.content)}`];
    if (message.role === "tool") {
      return [
        `Result of ${message.name}${message.failed ? " (failed)" : ""}: ${cut(renderContentAsText(message.content))}`,
      ];
    }
    return message.content.flatMap((part): string[] =>
      part.type === "text"
        ? [`Assistant: ${part.text}`]
        : part.type === "tool_call"
          ? [`Assistant called ${part.name}: ${cut(JSON.stringify(part.input))}`]
          : [],
    );
  });
  const text = lines.join("\n\n");
  return text.length > maxCharacters
    ? `[The start of the conversation is left out.]\n\n${text.slice(-maxCharacters)}`
    : text;
}

function cut(text: string): string {
  return text.length > MAX_TOOL_RESULT_CHARS
    ? `${text.slice(0, MAX_TOOL_RESULT_CHARS)}… [cut]`
    : text;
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

async function resolveAttachmentPart(
  file: ChatsPart,
  turn: Pick<Turn, "attachment">,
): Promise<TextPart | ImagePart> {
  const filePath = file.path ?? "";
  const description = `${filePath} (${file.mime ?? "of unknown type"}, ${file.size ?? 0} bytes)`;
  if (!IMAGE_TYPES.has(file.mime ?? "")) {
    return { type: "text", text: `Attached file: ${description}` };
  }
  try {
    const attachment = await turn.attachment(filePath);
    if (IMAGE_TYPES.has(attachment.mime)) {
      return { type: "image", mime: attachment.mime, base64: attachment.base64 };
    }
    return {
      type: "text",
      text: `Attached file: ${filePath} (${attachment.mime}, no longer an image)`,
    };
  } catch (error) {
    if (!(error instanceof ServerError) || !UNREADABLE_ATTACHMENT_CODES.has(error.code)) {
      throw error;
    }
    return {
      type: "text",
      text: `Attached file ${description} can no longer be read: ${error.message}`,
    };
  }
}

async function resolveAttachments(
  files: readonly ChatsPart[],
  turn: Pick<Turn, "attachment">,
  includeCaption: boolean,
): Promise<(TextPart | ImagePart)[]> {
  const resolved = await Promise.all(
    files.map(async (file): Promise<(TextPart | ImagePart)[]> => {
      const part = await resolveAttachmentPart(file, turn);
      if (!includeCaption || part.type !== "image" || file.text === undefined || file.text === "") {
        return [part];
      }
      return [part, { type: "text", text: file.text }];
    }),
  );
  return resolved.flat();
}

export async function toToolResultMessage(
  message: ChatsMessage,
  turn: Pick<Turn, "attachment">,
): Promise<ToolResultMessage> {
  const text = joinText(message);
  const imageFiles = message.parts.filter(
    (part) => part.type === "file" && IMAGE_TYPES.has(part.mime ?? ""),
  );
  const resolvedImages = await resolveAttachments(imageFiles, turn, true);
  return {
    role: "tool",
    call: message.call ?? "",
    name: message.name ?? "",
    content:
      imageFiles.length === 0 || text !== ""
        ? [{ type: "text", text }, ...resolvedImages]
        : resolvedImages,
    failed: message.outcome !== "ok",
  };
}

async function toUserMessage(
  message: ChatsMessage,
  turn: Pick<Turn, "attachment">,
): Promise<UserMessage> {
  const rawText = joinText(message);
  const text =
    message.from === undefined ? rawText : `Report from the chat you delegated to:\n\n${rawText}`;
  const files = message.parts.filter((part) => part.type === "file");
  const resolvedFiles = await resolveAttachments(files, turn, false);
  return {
    role: "user",
    content: text === "" ? resolvedFiles : [{ type: "text", text }, ...resolvedFiles],
  };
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
    stop: content.some((part) => part.type === "tool_call") ? "tool_use" : "stop",
  };
}

function stripLeadingCommand(message: ChatsMessage): string {
  return joinText(message).replace(LEADING_COMMAND_PATTERN, "").trim();
}

function historyPrompt(first: ChatsMessage, messages: readonly ChatsMessage[]): string {
  const original = `Original request:\n${stripLeadingCommand(first).slice(0, MAX_FIRST_MESSAGE)}`;
  const recent = messages
    .flatMap((message) => {
      if (message.role === "user" && message !== first) {
        return [`User: ${stripLeadingCommand(message)}`];
      }
      const text = message.role === "assistant" ? joinText(message).trim() : "";
      return text === "" ? [] : [`Assistant: ${text}`];
    })
    .join("\n\n");
  if (recent === "") return conversationPrompt(original);
  const prefix = `${original}\n\nRecent conversation:\n`;
  const budget = Math.max(0, MAX_TITLE_CONTEXT - conversationPrompt("").length - prefix.length);
  if (budget === 0) return conversationPrompt(original);
  return conversationPrompt(`${prefix}${recent.slice(-budget)}`);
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
