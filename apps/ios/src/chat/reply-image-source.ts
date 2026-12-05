import { fileLinkPath, linkTarget } from "./link-targets.ts";

/** What a Markdown image's URL points at. */
export type ReplyImageTarget =
  | { readonly kind: "web"; readonly uri: string }
  | { readonly kind: "file"; readonly path: string }
  | { readonly kind: "unsupported" };

export const REPLY_IMAGE = {
  /** The largest file the app downloads to show inline. */
  maxBytes: 20 * 1024 * 1024,
  /** The long side, in pixels, of the copy an inline image draws; the viewer gets the whole file. */
  displayPixels: 1600,
  /** The tallest an inline image stands in the transcript, in points. */
  maxHeight: 360,
  /** The shape a placeholder takes before the image says its own. */
  placeholderAspect: 4 / 3,
} as const;

const IMAGE_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "heic",
  "heif",
  "tif",
  "tiff",
  "bmp",
]);

/**
 * Where an image in a reply comes from: the web, inline data, or a file named by a path, which the
 * chat's folder resolves the way it resolves file links.
 */
export function replyImageTarget(url: string): ReplyImageTarget {
  if (/^https?:\/\//iu.test(url) || /^data:image\//iu.test(url)) return { kind: "web", uri: url };

  const target = linkTarget(url);

  return target.kind === "file"
    ? { kind: "file", path: fileLinkPath(url) }
    : { kind: "unsupported" };
}

/** Whether a path's extension names a picture format iOS draws. */
export function imageExtension(path: string): boolean {
  const extension = /\.([^./]+)$/u.exec(path)?.[1]?.toLowerCase();

  return extension !== undefined && IMAGE_EXTENSIONS.has(extension);
}

/**
 * A cache key for a host file: FNV-1a over its parts, as 16 hex digits. The parts include the
 * file's version, so a changed file gets a new key.
 */
export function hostFileKey(parts: readonly string[]): string {
  let hash = 0xcb_f2_9c_e4_84_22_23_25n;

  for (const character of parts.join("\u0000")) {
    hash ^= BigInt(character.codePointAt(0) ?? 0);
    hash = BigInt.asUintN(64, hash * 0x1_00_00_00_01_b3n);
  }

  return hash.toString(16).padStart(16, "0");
}

/** An image of `aspect` (width over height) fitted to a column `width` wide, no taller than `maxHeight`. */
export function replyImageSize(
  aspect: number,
  width: number,
  maxHeight: number = REPLY_IMAGE.maxHeight,
): { width: number; height: number } {
  if (!(aspect > 0) || width <= 0) return { width: Math.max(0, width), height: 0 };

  const height = Math.min(maxHeight, width / aspect);

  return { width: Math.min(width, height * aspect), height };
}
