const segmenter = new Intl.Segmenter();

export function displayWidth(text: string): number {
  return Bun.stringWidth(text);
}

export function padDisplay(text: string, width: number): string {
  const room = width - displayWidth(text);

  return room > 0 ? text + " ".repeat(room) : text;
}

export function truncateDisplay(text: string, width: number, ellipsis = ""): string {
  if (displayWidth(text) <= width) return text;
  const budget = Math.max(0, width - displayWidth(ellipsis));
  let kept = "";
  let used = 0;

  for (const { segment: grapheme } of segmenter.segment(text)) {
    const cells = displayWidth(grapheme);

    if (used + cells > budget) break;
    kept += grapheme;
    used += cells;
  }

  return `${kept}${displayWidth(ellipsis) <= width ? ellipsis : ""}`;
}
