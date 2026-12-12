import remend, { isWithinCodeBlock, isWithinMathBlock } from "remend";

const INLINE_REPAIR = { images: false, links: false, katex: false } as const;

/**
 * Preserve a single selectable document and the original source of completed blocks so iOS
 * can reuse their native views. Its streaming filter handles links, images, math and tables.
 * Only the growing paragraph needs inline repair. A blank line inside a fence or display
 * equation cannot safely separate its contents from the opening delimiter.
 */
export function streamingMarkdown(text: string): string {
  const lf = text.lastIndexOf("\n\n");
  const crlf = text.includes("\r") ? text.lastIndexOf("\r\n\r\n") : -1;
  const start = crlf > lf ? crlf + 4 : lf >= 0 ? lf + 2 : 0;
  const tail = text.slice(start);
  if (!/[*_`~]/u.test(tail)) return text;

  if (/```|~~~|\$\$/u.test(text)) {
    const end = text.length - 1;
    if (isWithinCodeBlock(text, end) || isWithinMathBlock(text, end)) return text;
    if (start > 0 && (isWithinCodeBlock(text, start) || isWithinMathBlock(text, start))) {
      return remend(text, INLINE_REPAIR);
    }
  }

  const repaired = remend(tail, INLINE_REPAIR);
  return repaired === tail ? text : text.slice(0, start) + repaired;
}
