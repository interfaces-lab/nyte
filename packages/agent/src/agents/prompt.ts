import { ServerError } from "@nyte-ai/sdk/server";
import type { ChatsEntry } from "@nyte-ai/sdk/server";
import { joinText } from "../turn.ts";
import type { Turn } from "../turn.ts";

const IMAGE_MIMES = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;

export type ImageMime = (typeof IMAGE_MIMES)[number];

export interface PromptImage {
  readonly mime: ImageMime;
  readonly base64: string;
  readonly path: string;
}

export interface AgentPrompt {
  readonly text: string;
  readonly images: readonly PromptImage[];
}

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const UNREADABLE_ATTACHMENT_CODES: ReadonlySet<string> = new Set(["not_found", "bad_request"]);

function parseSupportedImageMime(value: string | undefined): ImageMime | undefined {
  return IMAGE_MIMES.find((mime) => mime === value);
}

export async function buildAgentPrompt(
  entries: readonly ChatsEntry[],
  turn: Pick<Turn, "attachment">,
  options: { readonly images: boolean },
): Promise<AgentPrompt> {
  const textSections: string[] = [];
  const images: PromptImage[] = [];

  for (const { message } of entries) {
    const text = joinText(message).trim();

    if (text !== "") {
      textSections.push(
        message.from === undefined ? text : `Report from the chat you delegated to:\n\n${text}`,
      );
    }

    for (const part of message.parts) {
      if (part.type !== "file" || part.path === undefined) continue;
      const attachmentSummary = `Attached file: ${part.path} (${part.mime ?? "of unknown type"}, ${part.size ?? 0} bytes)`;

      if (!options.images || parseSupportedImageMime(part.mime) === undefined) {
        textSections.push(attachmentSummary);
        continue;
      }

      try {
        const attachment = await turn.attachment(part.path);
        const mime = parseSupportedImageMime(attachment.mime);

        if (
          mime !== undefined &&
          Buffer.byteLength(attachment.base64, "base64") <= MAX_IMAGE_BYTES
        ) {
          images.push({ mime, base64: attachment.base64, path: part.path });
        } else {
          textSections.push(attachmentSummary);
        }
      } catch (error) {
        if (!(error instanceof ServerError) || !UNREADABLE_ATTACHMENT_CODES.has(error.code)) {
          throw error;
        }
        textSections.push(`${attachmentSummary}, which can no longer be read: ${error.message}`);
      }
    }
  }

  return { text: textSections.join("\n\n"), images };
}
