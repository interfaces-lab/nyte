const EXTENSIONS: Readonly<Record<string, string>> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
  "image/tiff": "tiff",
  "image/bmp": "bmp",
};

const DATA_URI = /^data:([^;,]+)(;[^,]*)?,(.*)$/su;

/**
 * The name a photo is written under to share or save it: its own name without its extension, made
 * safe for a file URL, then the extension its MIME type calls for. Photos picks the media type from
 * that extension, so it has to match the bytes.
 */
export function photoFileName(name: string | undefined, mime: string): string {
  const extension = EXTENSIONS[mime.toLowerCase()] ?? "jpg";
  const stem = (name ?? "")
    .replace(/\.[^./]*$/u, "")
    .replaceAll(/[^\w.-]+/gu, "-")
    .replaceAll(/^[-.]+|-+$/gu, "");

  return `${stem === "" ? "Photo" : stem}.${extension}`;
}

/** The MIME type and bytes a base64 `data:` URI holds, or undefined for any other URI. */
export function dataUriBytes(uri: string): { mime: string; bytes: Uint8Array } | undefined {
  const match = DATA_URI.exec(uri);

  if (match === null || !(match[2] ?? "").includes(";base64")) return undefined;
  const binary = atob(match[3] ?? "");
  const bytes = new Uint8Array(binary.length);

  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);

  return { mime: match[1] ?? "", bytes };
}
