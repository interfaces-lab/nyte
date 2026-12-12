import type { ExtensionsImage } from "@nyte-ai/sdk/server";

const SERVER_MESSAGE_LIMIT = 16 << 20;
const IMAGE_CHARACTERS = SERVER_MESSAGE_LIMIT - (4 << 20);

/**
 * The images a tool answers with, in order, as many as fit one message, and a line for its text
 * naming each one left out.
 */
export function answerImages(images: readonly ExtensionsImage[]): {
  readonly images: ExtensionsImage[];
  readonly notes: string[];
} {
  const kept: ExtensionsImage[] = [];
  const notes: string[] = [];
  let left = IMAGE_CHARACTERS;

  for (const image of images) {
    if (image.data.length <= left) {
      kept.push(image);
      left -= image.data.length;
      continue;
    }

    const megabytes = ((image.data.length / 4) * 3) / (1 << 20);

    notes.push(
      `[An image of ${megabytes.toFixed(1)} MB was left out: a tool's images reach the model up to ${String(((IMAGE_CHARACTERS / 4) * 3) / (1 << 20))} MB at once.]`,
    );
  }

  return { images: kept, notes };
}
