import type { AssistantMessage, Message, ToolResultMessage, UserMessage } from "@nyte-ai/ai/types";
import { joinText } from "./turn.ts";
import type { ChatsEntry, ChatsMessage, ChatsPart } from "@nyte-ai/sdk/server";

/** The model that wrote a message: its provider, wire format and ID. */
export interface Origin {
  readonly provider: string;
  readonly api: string;
  readonly model: string;
}

interface KeptPart {
  readonly provider: string;
  readonly api: string;
  readonly model: string;
  readonly signature?: string;
  readonly redacted?: boolean;
}

function readKept(raw: string | undefined): KeptPart | undefined {
  if (raw === undefined || raw === "") return undefined;

  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }

  if (typeof parsed !== "object" || parsed === null) return undefined;

  const provider = "provider" in parsed ? parsed.provider : undefined;
  const api = "api" in parsed ? parsed.api : undefined;
  const model = "model" in parsed ? parsed.model : undefined;

  if (typeof provider !== "string" || typeof api !== "string" || typeof model !== "string") {
    return undefined;
  }

  const signature = "signature" in parsed ? parsed.signature : undefined;
  const redacted = "redacted" in parsed ? parsed.redacted : undefined;

  if (signature !== undefined && typeof signature !== "string") return undefined;
  if (redacted !== undefined && typeof redacted !== "boolean") return undefined;

  return {
    provider,
    api,
    model,
    signature,
    redacted,
  };
}

const UNKNOWN_ORIGIN: Origin = { provider: "unknown", api: "unknown", model: "unknown" };

const NO_USAGE: AssistantMessage["usage"] = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

/**
 * The parts to save for a response. Each part's `signature` is JSON naming the model that wrote it,
 * with what its provider needs back, because only that model can use a signature. Text that is
 * empty is left out, as the server takes none.
 */
export function partsFrom(message: AssistantMessage): ChatsPart[] {
  const origin: Origin = { provider: message.provider, api: message.api, model: message.model };
  let taggedOrigin = false;

  const keep = (signature?: string, redacted?: boolean): string | undefined => {
    if (signature === undefined && redacted === undefined && taggedOrigin) return undefined;
    taggedOrigin = true;

    return JSON.stringify({ ...origin, signature, redacted });
  };

  return message.content.flatMap((content): ChatsPart[] => {
    if (content.type === "toolCall") {
      const { id, name, arguments: input, thoughtSignature } = content;
      const signature = keep(thoughtSignature);

      return [
        signature === undefined
          ? { type: "tool_call", id, name, input }
          : { type: "tool_call", id, name, input, signature },
      ];
    }

    if (content.type === "thinking") {
      const signature = keep(content.thinkingSignature, content.redacted);

      return [
        signature === undefined
          ? { type: "thinking", text: content.thinking }
          : { type: "thinking", text: content.thinking, signature },
      ];
    }

    if (content.text === "") return [];
    const signature = keep(content.textSignature);

    return [
      signature === undefined
        ? { type: "text", text: content.text }
        : { type: "text", text: content.text, signature },
    ];
  });
}

/**
 * A chat's entries as the transcript a model reads, from its latest compaction on: the summary
 * stands in for everything before it. An assistant message says which model wrote it when this
 * engine saved it, and `unknown` otherwise, so signatures go back only to their own model.
 */
export function transcriptFrom(entries: readonly ChatsEntry[]): Message[] {
  const compacted = entries.findLastIndex((entry) => entry.message.role === "compaction");

  return entries.slice(Math.max(compacted, 0)).map((entry) => {
    const timestamp = Date.parse(entry.created_at);

    if (entry.message.role === "compaction") return summaryMessage(joinText(entry.message));
    if (entry.message.role === "assistant") return assistantFrom(entry.message, timestamp);
    if (entry.message.role === "tool") return toolResultFrom(entry.message, timestamp);

    return userFrom(entry.message, timestamp);
  });
}

/** A compaction's summary as the message a transcript starts with. */
export function summaryMessage(summary: string): UserMessage {
  return {
    role: "user",
    content: `The conversation before this point was summarized to fit the context window. Go on from this summary of it:\n\n${summary}`,
    timestamp: Date.now(),
  };
}

const TOOL_RESULT_CHARACTERS = 2000;

/**
 * A transcript as plain text for a model to summarize, with each tool result cut short and, when
 * the whole is longer than `characters`, its oldest part left out.
 */
export function transcriptText(transcript: readonly Message[], characters: number): string {
  const lines = transcript.flatMap((message): string[] => {
    if (message.role === "system") return [];

    if (message.role === "user") {
      const said =
        typeof message.content === "string"
          ? message.content
          : message.content.map((part) => (part.type === "text" ? part.text : "[image]")).join("");

      return [`User: ${said}`];
    }

    if (message.role === "toolResult") {
      const said = message.content
        .map((part) => (part.type === "text" ? part.text : "[image]"))
        .join("");
      const cut = said.length > TOOL_RESULT_CHARACTERS ? "… [cut]" : "";

      return [
        `Result of ${message.toolName}${message.isError ? " (failed)" : ""}: ${said.slice(0, TOOL_RESULT_CHARACTERS)}${cut}`,
      ];
    }

    return message.content.flatMap((part): string[] => {
      if (part.type === "text") return [`Assistant: ${part.text}`];
      if (part.type === "toolCall") {
        return [`Assistant called ${part.name}: ${JSON.stringify(part.arguments)}`];
      }

      return [];
    });
  });

  const text = lines.join("\n\n");

  return text.length > characters
    ? `[The start of the conversation is left out.]\n\n${text.slice(-characters)}`
    : text;
}

/** The messages among entries taken mid-run, which are the owner's and delegated chats' reports. */
export function steeredFrom(entries: readonly ChatsEntry[]): UserMessage[] {
  return entries
    .filter((entry) => entry.message.role === "user")
    .map((entry) => userFrom(entry.message, Date.parse(entry.created_at)));
}

export function toolResultFrom(message: ChatsMessage, timestamp: number): ToolResultMessage {
  return {
    role: "toolResult",
    toolCallId: message.call ?? "",
    toolName: message.name ?? "",
    content: [{ type: "text", text: joinText(message) }],
    isError: message.outcome !== "ok",
    timestamp,
  };
}

function userFrom(message: ChatsMessage, timestamp: number): UserMessage {
  const text = joinText(message);
  const content =
    message.from === undefined ? text : `Report from the chat you delegated to:\n\n${text}`;

  return { role: "user", content, timestamp };
}

function assistantFrom(message: ChatsMessage, timestamp: number): AssistantMessage {
  const read = message.parts.map((part) => readKept(part.signature));

  const origin = read.find((keeping) => keeping !== undefined) ?? UNKNOWN_ORIGIN;

  const content = message.parts.map((part, index): AssistantMessage["content"][number] => {
    const signature = read[index]?.signature;

    if (part.type === "tool_call") {
      return {
        type: "toolCall",
        id: part.id ?? "",
        name: part.name ?? "",
        arguments: part.input ?? {},
        thoughtSignature: signature,
      };
    }

    if (part.type === "thinking") {
      return {
        type: "thinking",
        thinking: part.text ?? "",
        thinkingSignature: signature,
        redacted: read[index]?.redacted,
      };
    }

    return { type: "text", text: part.text ?? "", textSignature: signature };
  });

  return {
    role: "assistant",
    content,
    provider: origin.provider,
    api: origin.api,
    model: origin.model,
    usage: NO_USAGE,
    stopReason: content.some((part) => part.type === "toolCall") ? "toolUse" : "stop",
    timestamp,
  };
}
