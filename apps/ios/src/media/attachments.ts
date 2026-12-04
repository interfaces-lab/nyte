import type { UserContent, Workspace } from "@nyte-ai/sdk";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { Image } from "react-native";

export const MAX_ATTACHMENTS = 3;

const MAX_IMAGE_BASE64_LENGTH = 230 * 1024;

const ENCODINGS = [
  { edge: 1280, compress: 0.7 },
  { edge: 960, compress: 0.55 },
  { edge: 768, compress: 0.45 },
] as const;

export type DraftPart =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "image"; readonly mime: string; readonly data: string };

export type DraftContent = string | readonly DraftPart[];

/** A photo ready to send: a local JPEG for display and its base64 data for the host. */
export interface PreparedImage {
  readonly uri: string;
  readonly image: Extract<DraftPart, { kind: "image" }>;
}

export async function uploadDraft(
  workspace: Workspace,
  content: DraftContent,
): Promise<UserContent> {
  if (typeof content === "string" || content.every((part) => part.kind === "text")) {
    return typeof content === "string"
      ? content
      : content.flatMap((part) => (part.kind === "text" ? [part] : []));
  }

  const files = await workspace.files();

  if (files.kind !== "available") throw new Error(`Photos can't be sent here: ${files.reason}`);

  return Promise.all(
    content.map(async (part, index) =>
      part.kind === "text"
        ? part
        : {
            kind: "file" as const,
            blob: await files.api.upload(decodeBase64(part.data)),
            mime: part.mime,
            name: `photo-${String(index + 1)}.jpg`,
          },
    ),
  );
}

async function* decodeBase64(data: string): AsyncIterable<Uint8Array> {
  yield Uint8Array.from(atob(data), (character) => character.charCodeAt(0));
}

/** Re-encodes a photo as a JPEG small enough to send, trying smaller sizes until one fits. */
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
