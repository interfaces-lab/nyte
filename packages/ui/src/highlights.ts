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

export interface HighlightToken {
  /** The run's text, not escaped. */
  readonly content: string;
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

/** The state of a stream that {@linkcode streamCode} and {@linkcode finishCode} update. */
export interface CodeStream {
  /** Call its `dispose()` to drop a stream before it finishes. */
  readonly tokenizer: StreamTokenizer;
  lines: readonly string[];
  fed: string;
}

/** Starts highlighting code that arrives in pieces, or returns `undefined` for a language it doesn't know. */
export function openCodeStream(language: string): CodeStream | undefined {
  if (!isSupportedLanguage(language)) return undefined;

  return { tokenizer: new StreamTokenizer(tokenOptions(language)), lines: [], fed: "" };
}

/** Highlights the whole code so far and returns every line as HTML, or `undefined` when `code` doesn't continue the stream or has a carriage return. */
export function streamCode(stream: CodeStream, code: string): readonly string[] | undefined {
  const added = appended(stream, code);

  if (added === undefined) return undefined;

  stream.lines = stream.lines.concat(stream.tokenizer.pushCode(added).map(themedLineHtml));
  stream.fed = code;

  return stream.lines.concat(escapeHtml(code.slice(code.lastIndexOf("\n") + 1)));
}

/** Highlights the rest of a {@linkcode CodeStream}'s code and ends it, or returns `undefined` and disposes it when `code` doesn't continue the stream. */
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
