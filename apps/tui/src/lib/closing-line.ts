const BLOCK_MARKERS = /^\s*(?:(?:[-*+]|[0-9]+[.)]|>|#{1,6})\s+)*/u;

const NOT_PROSE = /^$|\||^[ ]{4}|^\t|^```|^~~~|^<|^\[[^\]]+\]:|^[-*_=\s]+$|#$/u;

const FENCE = /^\s*(?:```|~~~)/u;

/** The last line of a Markdown text, when it is prose and no other line ends as it does. */
export function closingLine(markdown: string): string | null {
  const lines = markdown.trimEnd().split("\n");
  const last = lines.pop() ?? "";
  const prose = last.replace(BLOCK_MARKERS, "");
  const coded = lines.filter((line) => FENCE.test(line)).length % 2 === 1;

  return coded ||
    NOT_PROSE.test(last) ||
    NOT_PROSE.test(prose) ||
    lines.at(-1)?.includes("|") === true ||
    lines.some((line) => line.trimEnd().endsWith(prose))
    ? null
    : prose;
}
