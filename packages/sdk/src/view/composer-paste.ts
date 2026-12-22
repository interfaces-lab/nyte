export const PASTE_COLLAPSE_LINES = 8;

export const PASTE_COLLAPSE_CHARS = 2000;

export function unixLines(text: string): string {
  return text.includes("\r") ? text.replaceAll(/\r\n?/gu, "\n") : text;
}

export function pastedText(text: string): string {
  return unixLines(text).replace(/\n+$/u, "");
}

function lineCount(text: string): number {
  let lines = 1;

  for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", at + 1)) lines += 1;

  return lines;
}

export function collapsesPaste(text: string): boolean {
  return text.length > PASTE_COLLAPSE_CHARS || lineCount(text) > PASTE_COLLAPSE_LINES;
}

export function pasteSize(text: string): string {
  const lines = lineCount(text);

  return lines === 1
    ? `${text.length.toLocaleString("en-US")} characters`
    : `${lines.toLocaleString("en-US")} lines`;
}
