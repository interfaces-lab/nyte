const UTF8_FATAL = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

export function decodeText(bytes: Uint8Array): string | null {
  if (bytes.includes(0)) return null;

  try {
    return UTF8_FATAL.decode(bytes);
  } catch {
    return null;
  }
}
