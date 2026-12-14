const MARGIN = 4;

export function drawQR(rows: readonly string[]): readonly string[] {
  const size = rows.length + 2 * MARGIN;
  const light = (x: number, y: number): boolean => rows[y - MARGIN]?.[x - MARGIN] !== "1";
  const lines: string[] = [];

  for (let y = 0; y < size; y += 2) {
    let line = "";

    for (let x = 0; x < size; x++) {
      const top = light(x, y);
      const bottom = y + 1 >= size || light(x, y + 1);

      line += top && bottom ? "█" : top ? "▀" : bottom ? "▄" : " ";
    }

    lines.push(line);
  }

  return lines;
}
