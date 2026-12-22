import { fileLinkPath, linkTarget } from "./link-targets.ts";

export type ReplyImageTarget =
  | { readonly kind: "web"; readonly uri: string }
  | { readonly kind: "file"; readonly path: string }
  | { readonly kind: "unsupported" };

export const REPLY_IMAGE = {
  maxBytes: 20 * 1024 * 1024,
  displayPixels: 1600,
  maxHeight: 360,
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

export function replyImageTarget(url: string): ReplyImageTarget {
  if (/^https?:\/\//iu.test(url) || /^data:image\//iu.test(url)) return { kind: "web", uri: url };

  const target = linkTarget(url);

  return target.kind === "file"
    ? { kind: "file", path: fileLinkPath(url) }
    : { kind: "unsupported" };
}

export function imageExtension(path: string): boolean {
  const extension = /\.([^./]+)$/u.exec(path)?.[1]?.toLowerCase();

  return extension !== undefined && IMAGE_EXTENSIONS.has(extension);
}

export function hostFileKey(parts: readonly string[]): string {
  let hash = 0xcb_f2_9c_e4_84_22_23_25n;

  for (const character of parts.join("\u0000")) {
    hash ^= BigInt(character.codePointAt(0) ?? 0);
    hash = BigInt.asUintN(64, hash * 0x1_00_00_00_01_b3n);
  }

  return hash.toString(16).padStart(16, "0");
}

export function replyImageSize(
  aspect: number,
  width: number,
  maxHeight: number = REPLY_IMAGE.maxHeight,
): { width: number; height: number } {
  if (!(aspect > 0) || width <= 0) return { width: Math.max(0, width), height: 0 };

  const height = Math.min(maxHeight, width / aspect);

  return { width: Math.min(width, height * aspect), height };
}
