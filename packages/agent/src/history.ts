import { ServerError } from "@nyte-ai/sdk/server";
import type { ChatsMessage } from "@nyte-ai/sdk/server";
import { joinText } from "./turn.ts";
import type { Turn } from "./turn.ts";

const IMAGE_MIMES = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const UNREADABLE_ATTACHMENT_CODES: ReadonlySet<string> = new Set(["not_found", "bad_request"]);

type ImageMime = (typeof IMAGE_MIMES)[number];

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

export function summaryInstructions(turn: Pick<Turn, "compaction">): string {
  const asked = turn.compaction?.instructions?.trim() ?? "";

  return asked === ""
    ? SUMMARY_INSTRUCTIONS
    : `${SUMMARY_INSTRUCTIONS}\n\nThe user asked the summary to: ${asked}`;
}
