import type { ChatsEntry, ChatsMessage, ChatsPart } from "@nyte-ai/sdk/server";
import { readMessage } from "../history.ts";
import { parseJson, str } from "../read.ts";
import { joinText } from "../turn.ts";
import type { Turn } from "../turn.ts";
import { NO_USAGE } from "./types.ts";
import type { AssistantMessage, Message, ToolResultMessage, UserMessage } from "./types.ts";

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
