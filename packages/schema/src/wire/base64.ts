import { Type } from "typebox";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

const DECODING = new Int8Array(128).fill(-1);

for (let index = 0; index < ALPHABET.length; index += 1) {
  DECODING[ALPHABET.charCodeAt(index)] = index;
}

const HAS_NATIVE_BASE64 =
  typeof Uint8Array.fromBase64 === "function" &&
  typeof Uint8Array.prototype.toBase64 === "function";

const CHUNK_BYTES = 12_288;

export function encodeBase64(bytes: Uint8Array): string {
  if (HAS_NATIVE_BASE64) return bytes.toBase64();
  const length = bytes.byteLength;

  if (length === 0) return "";
  const parts: string[] = [];

  for (let start = 0; start < length; start += CHUNK_BYTES) {
    const end = Math.min(start + CHUNK_BYTES, length);
    let chunk = "";
    let index = start;

    for (; index + 2 < end; index += 3) {
      const triple = ((bytes[index] ?? 0) << 16) | ((bytes[index + 1] ?? 0) << 8) | (bytes[index + 2] ?? 0);
      chunk +=
        (ALPHABET[(triple >> 18) & 63] ?? "") +
        (ALPHABET[(triple >> 12) & 63] ?? "") +
        (ALPHABET[(triple >> 6) & 63] ?? "") +
        (ALPHABET[triple & 63] ?? "");
    }

    const rest = end - index;

    if (rest === 1) {
      const triple = (bytes[index] ?? 0) << 16;
      chunk += `${ALPHABET[(triple >> 18) & 63] ?? ""}${ALPHABET[(triple >> 12) & 63] ?? ""}==`;
    } else if (rest === 2) {
      const triple = ((bytes[index] ?? 0) << 16) | ((bytes[index + 1] ?? 0) << 8);
      chunk += `${ALPHABET[(triple >> 18) & 63] ?? ""}${ALPHABET[(triple >> 12) & 63] ?? ""}${ALPHABET[(triple >> 6) & 63] ?? ""}=`;
    }

    parts.push(chunk);
  }

  return parts.length === 1 ? (parts[0] ?? "") : parts.join("");
}

export function decodeBase64(value: string): Uint8Array {
  if (HAS_NATIVE_BASE64) return Uint8Array.fromBase64(value);
  const length = value.length;

  if (length === 0) return new Uint8Array(0);
  const padding = value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0;
  const output = new Uint8Array((length * 3) / 4 - padding);
  let out = 0;

  for (let index = 0; index < length; index += 4) {
    const c0 = DECODING[value.charCodeAt(index)] ?? 0;
    const c1 = DECODING[value.charCodeAt(index + 1)] ?? 0;
    const c2 = DECODING[value.charCodeAt(index + 2)] ?? 0;
    const c3 = DECODING[value.charCodeAt(index + 3)] ?? 0;
    const triple = (c0 << 18) | (c1 << 12) | ((c2 < 0 ? 0 : c2) << 6) | (c3 < 0 ? 0 : c3);
    output[out++] = (triple >> 16) & 0xff;
    if (out < output.length) output[out++] = (triple >> 8) & 0xff;
    if (out < output.length) output[out++] = triple & 0xff;
  }

  return output;
}

export const base64Bytes = Type.Codec(
  Type.String({ pattern: "^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$" }),
)
  .Decode(decodeBase64)
  .Encode(encodeBase64);
