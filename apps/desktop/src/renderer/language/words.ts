export const WORD_CHARACTER = /[\p{L}\p{N}_$]/u;

const WORDS = /^[\p{L}\p{N}_$]*$/u;

export function wordStart(line: string, column: number): number {
  let start = column;

  while (start > 0 && WORD_CHARACTER.test(line.charAt(start - 1))) start -= 1;

  return start;
}

export function continuesWord(line: string, start: number, caret: number): boolean {
  return caret >= start && WORDS.test(line.slice(start, caret));
}
