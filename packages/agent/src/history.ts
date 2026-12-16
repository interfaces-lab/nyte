import { ServerError } from "@nyte-ai/sdk/server";
import type { ChatsMessage } from "@nyte-ai/sdk/server";
import { joinText } from "./turn.ts";
import type { Turn } from "./turn.ts";

const IMAGE_MIMES = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const UNREADABLE_ATTACHMENT_CODES: ReadonlySet<string> = new Set(["not_found", "bad_request"]);

export type ImageMime = (typeof IMAGE_MIMES)[number];

/** A piece of a message as a model reads it: text, or an image it can see. */
export type InputPart =
  | { readonly type: "text"; readonly text: string }
  | {
      readonly type: "image";
      readonly mime: ImageMime;
      readonly base64: string;
      readonly path: string;
    };

const SUMMARY_INSTRUCTIONS = `You are summarizing a conversation between a user and a coding agent, because it has grown too long for the agent to keep reading. The agent will go on from your summary alone, so write everything it needs and nothing else.

Write:
- What the user asked for, in their words where they matter, and the latest request in full.
- What has been done: files read, created and changed, with their paths, commands run and what they showed.
- What was decided, and why.
- What is still to do, starting with the very next step.

Write plain text. Do not address the user, and do not call any tool.`;

function imageMime(mime: string | undefined): ImageMime | undefined {
  return IMAGE_MIMES.find((each) => each === mime);
}

/**
 * Reads a user message or a tool result into what a model is given: its text, then each attached
 * file. With `images` set, an image that can still be read comes as an image, followed by the note
 * the server kept on how it was scaled. Any other file is named in a line of text.
 */
export async function readMessage(
  message: ChatsMessage,
  turn: Pick<Turn, "attachment">,
  options: { readonly images: boolean },
): Promise<InputPart[]> {
  const text = joinText(message);
  const files = await Promise.all(
    message.parts.map(async (part): Promise<InputPart[]> => {
      if (part.type !== "file" || part.path === undefined) return [];
      const named = `Attached file: ${part.path} (${part.mime ?? "of unknown type"}, ${part.size ?? 0} bytes)`;

      if (!options.images || imageMime(part.mime) === undefined) {
        return [{ type: "text", text: named }];
      }

      try {
        const attachment = await turn.attachment(part.path);
        const mime = imageMime(attachment.mime);
        const { base64 } = attachment;

        if (mime === undefined || Buffer.byteLength(base64, "base64") > MAX_IMAGE_BYTES) {
          return [{ type: "text", text: named }];
        }

        return [
          { type: "image", mime, base64, path: part.path },
          ...(part.text === undefined || part.text === ""
            ? []
            : [{ type: "text" as const, text: part.text }]),
        ];
      } catch (error) {
        if (!(error instanceof ServerError) || !UNREADABLE_ATTACHMENT_CODES.has(error.code)) {
          throw error;
        }

        return [{ type: "text", text: `${named}, which can no longer be read: ${error.message}` }];
      }
    }),
  );

  return [
    ...(text === ""
      ? []
      : [
          {
            type: "text" as const,
            text:
              message.from === undefined
                ? text
                : `Report from the chat you delegated to:\n\n${text}`,
          },
        ]),
    ...files.flat(),
  ];
}

/**
 * Renders a chat as plain text from its latest summary on, for a model to summarize or for a new
 * session to go on from. Tool inputs and results are cut at `partChars`, the whole keeps its last
 * `totalChars`, and thinking is left out.
 */
export function renderHistory(
  messages: readonly ChatsMessage[],
  { partChars, totalChars }: { readonly partChars: number; readonly totalChars: number },
): string {
  const cut = (text: string): string =>
    text.length > partChars ? `${text.slice(0, partChars)}… [cut]` : text;
  const start = Math.max(
    messages.findLastIndex((message) => message.role === "compaction"),
    0,
  );
  const rendered = messages
    .slice(start)
    .flatMap((message): string[] => {
      const text = joinText(message).trim();

      if (message.role === "compaction") return [`Summary of what came before: ${text}`];
      if (message.role === "tool") {
        return [
          `Result of ${message.name ?? "a tool"}${message.outcome === "ok" ? "" : " (failed)"}: ${cut(text)}`,
        ];
      }

      const speaker =
        message.role === "assistant"
          ? "Assistant"
          : message.from === undefined
            ? "User"
            : "Report from the chat you delegated to";

      return [
        ...(text === "" ? [] : [`${speaker}: ${text}`]),
        ...message.parts.flatMap((part) =>
          part.type === "tool_call"
            ? [
                `Assistant called ${part.name ?? "a tool"}: ${cut(JSON.stringify(part.input ?? {}))}`,
              ]
            : part.type === "file" && part.path !== undefined
              ? [`Attached file: ${part.path}`]
              : [],
        ),
      ];
    })
    .join("\n\n");

  return rendered.length > totalChars
    ? `[The start of the conversation is left out.]\n\n${rendered.slice(-totalChars)}`
    : rendered;
}

/** The summary instructions, with what the user asked the summary to do when they said. */
export function summaryInstructions(turn: Pick<Turn, "compaction">): string {
  const asked = turn.compaction?.instructions?.trim() ?? "";

  return asked === ""
    ? SUMMARY_INSTRUCTIONS
    : `${SUMMARY_INSTRUCTIONS}\n\nThe user asked the summary to: ${asked}`;
}
