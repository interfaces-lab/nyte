/** A paste with more lines than this is shown collapsed in a composer. */
export const PASTE_COLLAPSE_LINES = 8;

/** A paste longer than this many characters is shown collapsed, even on one line. */
export const PASTE_COLLAPSE_CHARS = 2000;

/** `text` with each CRLF and lone CR as LF. */
export function unixLines(text: string): string {
  return text.includes("\r") ? text.replaceAll(/\r\n?/gu, "\n") : text;
}

/** What a paste holds once it is text: LF line endings, without the newlines it ends with. */
export function pastedText(text: string): string {
  return unixLines(text).replace(/\n+$/u, "");
}

function lineCount(text: string): number {
  let lines = 1;

  for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", at + 1)) lines += 1;

  return lines;
}

/**
 * Whether a composer shows a paste collapsed: when it has more than {@linkcode
 * PASTE_COLLAPSE_LINES} lines or {@linkcode PASTE_COLLAPSE_CHARS} characters. Pass the text as
 * {@linkcode pastedText} gives it.
 */
export function collapsesPaste(text: string): boolean {
  return text.length > PASTE_COLLAPSE_CHARS || lineCount(text) > PASTE_COLLAPSE_LINES;
}

/** How big a collapsed paste is, as "12 lines", or as "2,400 characters" when it is one line. */
export function pasteSize(text: string): string {
  const lines = lineCount(text);

  return lines === 1
    ? `${text.length.toLocaleString("en-US")} characters`
    : `${lines.toLocaleString("en-US")} lines`;
}
