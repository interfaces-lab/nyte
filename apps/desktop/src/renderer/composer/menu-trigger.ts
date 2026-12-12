/**
 * The text after a one-line draft's leading `/name `, while the caret is past
 * it: `start` is where that text begins, `query` runs from there to the caret.
 *
 * @category presentation
 */
export interface CommandArgument {
  readonly command: string;
  readonly start: number;
  readonly query: string;
}

const COMMAND_ARGUMENT = /^[ \t]*\/([a-z0-9][a-z0-9-]*)[ \t]+/u;

/**
 * Finds the text a draft gives the command it starts with, or undefined when
 * it starts with none, spans lines, or the caret is before that text.
 *
 * @category presentation
 */
export function findCommandArgument(value: string, cursor: number): CommandArgument | undefined {
  const found = COMMAND_ARGUMENT.exec(value);
  const command = found?.[1];

  if (found === null || command === undefined || /[\r\n]/u.test(value)) return undefined;
  const start = found[0].length;

  return cursor < start ? undefined : { command, start, query: value.slice(start, cursor) };
}

export interface CompletionTrigger {
  readonly kind: "@" | "/";
  readonly start: number;
  readonly end: number;
  readonly query: string;
}

export function completionTrigger(
  value: string,
  cursor = value.length,
): CompletionTrigger | undefined {
  const caret = Math.max(0, Math.min(cursor, value.length));
  let start = caret;

  while (start > 0 && (value[start - 1] ?? "").trim() !== "") start -= 1;
  const kind = value[start];

  if (start === caret) return undefined;

  if (kind === "@" || kind === "/") {
    return {
      kind,
      start,
      end: tokenEnd(value, caret, false),
      query: value.slice(start + 1, caret),
    };
  }
  const opener = value.lastIndexOf("(@", caret - 2);
  const query = value.slice(opener + 2, caret);

  if (opener < start || opener + 2 > caret || query.includes(")")) return undefined;

  return { kind: "@", start: opener + 1, end: tokenEnd(value, caret, true), query };
}

function tokenEnd(value: string, caret: number, parenthesized: boolean): number {
  const stop = value.slice(caret).search(parenthesized ? /[\s)]/u : /\s/u);

  return stop === -1 ? value.length : caret + stop;
}
