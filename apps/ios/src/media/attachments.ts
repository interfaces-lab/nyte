import type { UserContent, Workspace } from "@nyte-ai/sdk";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { Image } from "react-native";
import { readAttachment } from "./files-picker.ts";

const ENCODINGS = [
  { edge: 1568, compress: 0.8 },
  { edge: 1280, compress: 0.7 },
  { edge: 1024, compress: 0.6 },
] as const;

const MAX_IMAGE_BASE64_LENGTH = 1024 * 1024;

export type DraftPart =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "image"; readonly mime: string; readonly data: string }
  | {
      readonly kind: "file";
      readonly name: string;
      readonly mime: string;
      readonly size: number;
      readonly uri: string;
    };

export type DraftContent = string | readonly DraftPart[];

/** A photo ready to send: a local JPEG for display and its base64 data for the host. */
export interface PreparedImage {
  readonly uri: string;
  readonly image: Extract<DraftPart, { kind: "image" }>;
}

/** Uploads every photo and file in `content` to `workspace`, in order, and keeps the text as it is. */
export async function uploadDraft(
  workspace: Workspace,
  content: DraftContent,
): Promise<UserContent> {
  if (typeof content === "string" || content.every((part) => part.kind === "text")) return content;

  const files = await workspace.files();

  if (files.kind !== "available") {
    throw new Error(`Attachments can't be sent here: ${files.reason}`);
  }

  let photo = 0;

  return Promise.all(
    content.map(async (part) => {
      switch (part.kind) {
        case "text":
          return part;
        case "image": {
          photo += 1;
          const name = `photo-${String(photo)}.jpg`;

          return {
            kind: "file" as const,
            blob: await files.api.upload(once(decodeBase64(part.data))),
            mime: part.mime,
            name,
          };
        }
        case "file":
          return {
            kind: "file" as const,
            blob: await files.api.upload(once(await readAttachment(part.uri))),
            mime: part.mime,
            name: part.name,
          };
        default: {
          const exhaustive: never = part;

          return exhaustive;
        }
      }
    }),
  );
}

/** Whether `content` carries a photo or a file, which needs the host to take an upload. */
export function hasAttachments(content: DraftContent): boolean {
  return typeof content !== "string" && content.some((part) => part.kind !== "text");
}

async function* once(bytes: Uint8Array): AsyncIterable<Uint8Array> {
  yield bytes;
}

function decodeBase64(data: string): Uint8Array {
  return Uint8Array.from(atob(data), (character) => character.charCodeAt(0));
}

/**
 * Re-encodes a photo as a JPEG of at most 1568 pixels on its long side and 1 MiB of base64, trying
 * smaller sizes until one fits. 1568 is the most Anthropic's models look at before they scale an
 * image down themselves, and inside the host's own 2000×2000 limit, so the host never resizes it
 * again. The size budget is the draft's: it keeps the data in the host's store until it is sent.
 */
export async function prepareImage(source: string): Promise<PreparedImage> {
  const uri = source.startsWith("/") ? `file://${source}` : source;
  const size = await Image.getSize(uri);
  const context = ImageManipulator.manipulate(uri);

  try {
    for (const encoding of ENCODINGS) {
      const prepared = await encode(context, size, encoding);

      if (prepared !== undefined) return prepared;
    }

    throw new Error("This photo is too large to attach. Choose a smaller image or crop it first.");
  } finally {
    context.release();
  }
}

async function encode(
  context: ReturnType<typeof ImageManipulator.manipulate>,
  size: { width: number; height: number },
  encoding: (typeof ENCODINGS)[number],
): Promise<PreparedImage | undefined> {
  context.reset();

  if (Math.max(size.width, size.height) > encoding.edge) {
    context.resize(
      size.width >= size.height ? { width: encoding.edge } : { height: encoding.edge },
    );
  }

  const rendered = await context.renderAsync();

  try {
    const saved = await rendered.saveAsync({
      format: SaveFormat.JPEG,
      compress: encoding.compress,
      base64: true,
    });

    if (saved.base64 === undefined || saved.base64.length > MAX_IMAGE_BASE64_LENGTH) {
      return undefined;
    }

    return { uri: saved.uri, image: { kind: "image", mime: "image/jpeg", data: saved.base64 } };
  } finally {
    rendered.release();
  }
}
