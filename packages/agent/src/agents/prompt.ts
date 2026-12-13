import { ServerError } from "@nyte-ai/sdk/server";
import type { ChatsEntry } from "@nyte-ai/sdk/server";
import { joinText } from "../turn.ts";
import type { Turn } from "../turn.ts";

/** An image sent with a message, read from the chat's uploads. */
export interface PromptImage {
  readonly mime: string;
  readonly base64: string;
  /** Where the image is on this machine, for an agent that takes a path. */
  readonly path: string;
}

/** What the owner sent, as an agent takes it: text, and the images sent with it. */
export interface AgentPrompt {
  /** The messages' text. A file that isn't given as an image is named by its path, for the agent to read. */
  readonly text: string;
  readonly images: readonly PromptImage[];
}

const IMAGE_TYPES: ReadonlySet<string> = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
]);

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

const UNREADABLE: ReadonlySet<string> = new Set(["not_found", "bad_request"]);

/**
 * The prompt for the user messages `entries`. Images are read through the turn when `images` is
 * true, the agent taking them; every other file, and an image that can't be read or is too large,
 * is named in the text with its path, which an agent with its own tools can open.
 */
export async function promptFrom(
  entries: readonly ChatsEntry[],
  turn: Pick<Turn, "attachment">,
  options: { readonly images: boolean },
): Promise<AgentPrompt> {
  const said: string[] = [];
  const images: PromptImage[] = [];

  for (const { message } of entries) {
    const text = joinText(message).trim();

    if (text !== "") {
      said.push(
        message.from === undefined ? text : `Report from the chat you delegated to:\n\n${text}`,
      );
    }

    for (const part of message.parts) {
      if (part.type !== "file" || part.path === undefined) continue;
      const named = `Attached file: ${part.path} (${part.mime ?? "of unknown type"}, ${part.size ?? 0} bytes)`;

      if (!options.images || !IMAGE_TYPES.has(part.mime ?? "")) {
        said.push(named);

        continue;
      }

      try {
        const read = await turn.attachment(part.path);

        if (
          IMAGE_TYPES.has(read.mime) &&
          Buffer.byteLength(read.base64, "base64") <= MAX_IMAGE_BYTES
        ) {
          images.push({ mime: read.mime, base64: read.base64, path: part.path });
        } else {
          said.push(named);
        }
      } catch (error) {
        if (!(error instanceof ServerError) || !UNREADABLE.has(error.code)) throw error;
        said.push(`${named}, which can no longer be read: ${error.message}`);
      }
    }
  }

  return { text: said.join("\n\n"), images };
}
