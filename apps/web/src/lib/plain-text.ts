const MARKS =
  /(?<ticks>`+)(?<code>.+?)\k<ticks>|<\/?[a-z][^>]*>|^>[ \t]?|\\(?<escaped>[!-/:-@[-`{-~])|\*(?=\S)|(?<=\S)\*|(?<!\w)_+(?=\S)|(?<=\S)_+(?!\w)|~~/gimsu;

const TABLE_ROW = /^\|.*\|\n\|[\s|:-]+\|\n(?<row>\|.*\|)$/u;

/** The words of a Markdown block as a reader sees them. A table row, which comes under its header, is its cells. */
export function plainText(markdown: string): string {
  const row = TABLE_ROW.exec(markdown.trim())?.groups?.row;

  if (row !== undefined) {
    return row
      .slice(1, -1)
      .split(/(?<!\\)\|/u)
      .map((cell) => plainText(cell.replaceAll(String.raw`\|`, "|")))
      .filter((cell) => cell !== "")
      .join(" · ");
  }

  return markdown
    .replaceAll(MARKS, (_mark, _ticks, code?: string, escaped?: string) => code ?? escaped ?? "")
    .replaceAll(/\s+/gu, " ")
    .trim();
}
