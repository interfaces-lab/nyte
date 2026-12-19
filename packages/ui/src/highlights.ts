import { codeToTokens, isSupportedLanguage, StreamTokenizer } from "@pierre/highlights";
import type { Lang, ThemedToken } from "@pierre/highlights";

import { codeThemes } from "./code-themes.ts";

export { codeToTokens, isSupportedLanguage, StreamTokenizer };

export type { Lang, Theme, ThemedToken } from "@pierre/highlights";

const HTML_ESCAPES = new Map([
  ["&", "&amp;"],
  ["<", "&lt;"],
  [">", "&gt;"],
  ['"', "&quot;"],
]);

function escapeHtml(text: string): string {
  return text.replaceAll(/[&<>"]/gu, (character) => HTML_ESCAPES.get(character) ?? character);
}

/** One coloured run of a highlighted line, from {@linkcode highlightTokens}: its text and its inline style. */
export interface HighlightToken {
  /** The run's text, not escaped. */
  readonly content: string;
  /** The run's colours as an inline CSS declaration list, using the `--diffs-token-` variables. */
  readonly style: string;
}

function tokenOptions(language: Lang) {
  return {
    lang: language,
    themes: codeThemes,
    defaultColor: false,
    cssVariablePrefix: "--diffs-token-",
    tokenizeMaxLineLength: 1000,
  } as const;
}

/** Highlights code as lines of tokens, or returns `undefined` for a language it doesn't know. */
export function highlightTokens(
  code: string,
  language: string,
): readonly (readonly HighlightToken[])[] | undefined {
  if (!isSupportedLanguage(language)) return undefined;

  return codeToTokens(code, tokenOptions(language)).tokens.map(styleLine);
}

/** Highlights code as one HTML string per line, or returns `undefined` for a language it doesn't know. */
export function highlightCode(code: string, language: string): readonly string[] | undefined {
  return highlightTokens(code, language)?.map(lineHtml);
}

/**
 * Code highlighted as it streams in, from {@linkcode openCodeStream}. Pass it to
 * {@linkcode streamCode} and {@linkcode finishCode}, which update it, and don't change it yourself.
 */
export interface CodeStream {
  /** The tokenizer the code goes to. Call its `dispose()` to drop a stream before it finishes. */
  readonly tokenizer: StreamTokenizer;
  /** The HTML of every line the tokenizer has finished so far. */
  lines: readonly string[];
  /** All the code fed to the tokenizer so far. */
  fed: string;
}

/** Starts highlighting code that arrives in pieces, or returns `undefined` for a language it doesn't know. */
export function openCodeStream(language: string): CodeStream | undefined {
  if (!isSupportedLanguage(language)) return undefined;

  return { tokenizer: new StreamTokenizer(tokenOptions(language)), lines: [], fed: "" };
}

/**
 * Highlights the code a {@linkcode CodeStream} has gained since the last call, and returns every
 * line so far as one HTML string each. `code` is the whole code so far, not only the new part.
 * The last line, which may still grow, comes back escaped but not coloured.
 *
 * Returns `undefined` when `code` doesn't start with what the stream has seen, or contains a
 * carriage return. Dispose the stream's tokenizer then, and open a new stream.
 */
export function streamCode(stream: CodeStream, code: string): readonly string[] | undefined {
  const added = appended(stream, code);

  if (added === undefined) return undefined;

  stream.lines = stream.lines.concat(stream.tokenizer.pushCode(added).map(themedLineHtml));
  stream.fed = code;

  return stream.lines.concat(escapeHtml(code.slice(code.lastIndexOf("\n") + 1)));
}

/**
 * Highlights the rest of a {@linkcode CodeStream}'s code and ends the stream, returning every line
 * as one HTML string each. Returns `undefined`, and disposes the tokenizer, when `code` doesn't
 * continue what the stream has seen. Highlight the code with {@linkcode highlightCode} then.
 */
export function finishCode(stream: CodeStream, code: string): readonly string[] | undefined {
  const added = appended(stream, code);

  if (added === undefined) {
    stream.tokenizer.dispose();

    return undefined;
  }

  return stream.lines.concat(
    stream.tokenizer.pushCode(added).map(themedLineHtml),
    stream.tokenizer.end().map(themedLineHtml),
  );
}

function appended(stream: CodeStream, code: string): string | undefined {
  if (!code.startsWith(stream.fed)) return undefined;
  const added = code.slice(stream.fed.length);

  return added.includes("\r") ? undefined : added;
}

function styleLine(line: readonly ThemedToken[]): readonly HighlightToken[] {
  return line.map((token) => ({
    content: token.content,
    style: Object.entries(token.htmlStyle ?? {})
      .map(([property, value]) => `${property}:${value}`)
      .join(";"),
  }));
}

function lineHtml(line: readonly HighlightToken[]): string {
  return line
    .map((token) => `<span style="${escapeHtml(token.style)}">${escapeHtml(token.content)}</span>`)
    .join("");
}

function themedLineHtml(line: readonly ThemedToken[]): string {
  return lineHtml(styleLine(line));
}
