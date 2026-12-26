export type LineBreak = "\n" | "\r\n" | "\r";

/** The first line break of a text, which the editor writes for all of them. */
export function firstLineBreak(text: string): LineBreak | undefined {
  const found = /\r\n|\r|\n/u.exec(text)?.[0];

  return found === "\n" || found === "\r\n" || found === "\r" ? found : undefined;
}

/** The line break that a text uses, "mixed" when it has several, and undefined when it has none. */
export function readLineBreak(text: string): LineBreak | "mixed" | undefined {
  if (!text.includes("\r")) return text.includes("\n") ? "\n" : undefined;
  const found = new Set(text.match(/\r\n|\r|\n/gu));

  if (found.size > 1) return "mixed";

  return found.has("\r\n") ? "\r\n" : "\r";
}

/** The text with every line break rewritten, as the editor does with a text that it opens. */
export function withLineBreak(text: string, lineBreak: LineBreak): string {
  const plain = text.includes("\r") ? text.replaceAll(/\r\n|\r/gu, "\n") : text;

  return lineBreak === "\n" ? plain : plain.replaceAll("\n", lineBreak);
}
