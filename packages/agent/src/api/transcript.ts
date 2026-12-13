import { ServerError } from "@nyte-ai/sdk/server";
import type { ChatsEntry, ChatsMessage, ChatsPart } from "@nyte-ai/sdk/server";
import { joinText } from "../turn.ts";
import type { Turn } from "../turn.ts";
import type {
  AssistantMessage,
  ImagePart,
  Message,
  TextPart,
  ToolResultMessage,
  UserMessage,
} from "./types.ts";
import { NO_USAGE } from "./types.ts";

/** Where a transcript reads the files sent with the owner's messages. */
export type Attachments = Pick<Turn, "attachment">;

const IMAGE_TYPES: ReadonlySet<string> = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
]);

const UNREADABLE: ReadonlySet<string> = new Set(["not_found", "bad_request"]);

interface Kept {
  readonly provider: string;
  readonly api: string;
  readonly model: string;
  readonly signature?: string;
  readonly redacted?: boolean;
}

function readKept(raw: string | undefined): Kept | undefined {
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
  const signature = "signature" in parsed ? parsed.signature : undefined;
  const redacted = "redacted" in parsed ? parsed.redacted : undefined;

  if (typeof provider !== "string" || typeof api !== "string" || typeof model !== "string") {
    return undefined;
  }

  return {
    provider,
    api,
    model,
    signature: typeof signature === "string" ? signature : undefined,
    redacted: redacted === true ? true : undefined,
  };
}

/**
 * The parts to save for a response. A part's `signature` is JSON naming the model that wrote it,
 * with what its provider needs back, because only that model can use it. The first part always
 * names the model, so a message read back knows who wrote it. Empty text is left out, as the
 * server takes none.
 */
export function partsFrom(message: AssistantMessage): ChatsPart[] {
  const origin = { provider: message.provider, api: message.api, model: message.model };
  let named = false;

  const keep = (signature?: string, redacted?: boolean): string | undefined => {
    if (signature === undefined && redacted === undefined && named) return undefined;
    named = true;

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
          signature: keep(part.signature),
        },
      ];
    }

    if (part.type === "thinking") {
      return [
        { type: "thinking", text: part.text, signature: keep(part.signature, part.redacted) },
      ];
    }

    return part.text === ""
      ? []
      : [{ type: "text", text: part.text, signature: keep(part.signature) }];
  });
}

/**
 * A chat's entries as the transcript a model reads, from its latest compaction on: the summary
 * stands in for everything before it. An assistant message says which model wrote it when this
 * engine saved it, and `unknown` otherwise, so a signature goes back only to its own model. The
 * images sent with the owner's messages are read through `attachments`, and every other file is
 * named for the model to read with its tools.
 */
export async function transcriptFrom(
  entries: readonly ChatsEntry[],
  attachments: Attachments,
): Promise<Message[]> {
  const compacted = entries.findLastIndex((entry) => entry.message.role === "compaction");

  return Promise.all(
    entries.slice(Math.max(compacted, 0)).map(async (entry): Promise<Message> => {
      const { message } = entry;

      if (message.role === "compaction") return summaryMessage(joinText(message));
      if (message.role === "assistant") return assistantFrom(message);
      if (message.role === "tool") return toolResultFrom(message, attachments);

      return userFrom(message, attachments);
    }),
  );
}

/** A compaction's summary as the message a transcript starts with. */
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

const TOOL_RESULT_CHARACTERS = 2000;

function plain(content: readonly (TextPart | ImagePart)[]): string {
  return content.map((part) => (part.type === "text" ? part.text : "[image]")).join("");
}

/**
 * A transcript as plain text for a model to summarize, with each tool result cut short and, when
 * the whole is longer than `characters`, its oldest part left out.
 */
export function transcriptText(transcript: readonly Message[], characters: number): string {
  const lines = transcript.flatMap((message): string[] => {
    if (message.role === "user") return [`User: ${plain(message.content)}`];

    if (message.role === "tool") {
      const said = plain(message.content);
      const cut = said.length > TOOL_RESULT_CHARACTERS ? "… [cut]" : "";

      return [
        `Result of ${message.name}${message.failed ? " (failed)" : ""}: ${said.slice(0, TOOL_RESULT_CHARACTERS)}${cut}`,
      ];
    }

    return message.content.flatMap((part): string[] => {
      if (part.type === "text") return [`Assistant: ${part.text}`];
      if (part.type === "tool_call") {
        return [`Assistant called ${part.name}: ${JSON.stringify(part.input)}`];
      }

      return [];
    });
  });
  const text = lines.join("\n\n");

  return text.length > characters
    ? `[The start of the conversation is left out.]\n\n${text.slice(-characters)}`
    : text;
}

/**
 * The messages among entries taken mid-run, which are the owner's and delegated chats' reports,
 * with their files as `transcriptFrom` gives them.
 */
export async function steeredFrom(
  entries: readonly ChatsEntry[],
  attachments: Attachments,
): Promise<UserMessage[]> {
  return Promise.all(
    entries
      .filter((entry) => entry.message.role === "user")
      .map((entry) => userFrom(entry.message, attachments)),
  );
}

/**
 * A tool's result as the model reads it: its text, then the images it returned, read through
 * `attachments`, each followed by how it was scaled when it was.
 */
export async function toolResultFrom(
  message: ChatsMessage,
  attachments: Attachments,
): Promise<ToolResultMessage> {
  const said = joinText(message);
  const images = message.parts.filter(
    (part) => part.type === "file" && IMAGE_TYPES.has(part.mime ?? ""),
  );
  const shown = await Promise.all(
    images.map(async (part): Promise<(TextPart | ImagePart)[]> => {
      const read = await fileContent(part, attachments);

      return part.text === undefined || part.text === "" || read.type !== "image"
        ? [read]
        : [read, { type: "text", text: part.text }];
    }),
  );

  return {
    role: "tool",
    call: message.call ?? "",
    name: message.name ?? "",
    content:
      images.length === 0 || said !== ""
        ? [{ type: "text", text: said }, ...shown.flat()]
        : shown.flat(),
    failed: message.outcome !== "ok",
  };
}

async function userFrom(message: ChatsMessage, attachments: Attachments): Promise<UserMessage> {
  const said = joinText(message);
  const words =
    message.from === undefined ? said : `Report from the chat you delegated to:\n\n${said}`;
  const files = message.parts.filter((part) => part.type === "file");
  const given = await Promise.all(files.map((file) => fileContent(file, attachments)));

  return {
    role: "user",
    content: words === "" ? given : [{ type: "text", text: words }, ...given],
  };
}

async function fileContent(
  file: ChatsPart,
  attachments: Attachments,
): Promise<TextPart | ImagePart> {
  const path = file.path ?? "";
  const named = `${path} (${file.mime ?? "of unknown type"}, ${file.size ?? 0} bytes)`;

  if (!IMAGE_TYPES.has(file.mime ?? "")) return { type: "text", text: `Attached file: ${named}` };

  try {
    const read = await attachments.attachment(path);

    if (IMAGE_TYPES.has(read.mime)) return { type: "image", mime: read.mime, base64: read.base64 };

    return { type: "text", text: `Attached file: ${path} (${read.mime}, no longer an image)` };
  } catch (error) {
    if (!(error instanceof ServerError) || !UNREADABLE.has(error.code)) throw error;

    return { type: "text", text: `Attached file ${named} can no longer be read: ${error.message}` };
  }
}

function assistantFrom(message: ChatsMessage): AssistantMessage {
  const read = message.parts.map((part) => readKept(part.signature));
  const origin = read.find((kept) => kept !== undefined);
  const content = message.parts.map((part, index): AssistantMessage["content"][number] => {
    const signature = read[index]?.signature;

    if (part.type === "tool_call") {
      return {
        type: "tool_call",
        id: part.id ?? "",
        name: part.name ?? "",
        input: part.input ?? {},
        signature,
      };
    }

    if (part.type === "thinking") {
      return {
        type: "thinking",
        text: part.text ?? "",
        signature,
        redacted: read[index]?.redacted,
      };
    }

    return { type: "text", text: part.text ?? "", signature };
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
