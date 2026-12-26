const COLUMNS = 38;

const ROWS = 19;

const DOTS = [
  [0x01, 0x08],
  [0x02, 0x10],
  [0x04, 0x20],
  [0x40, 0x80],
] as const;

const BRAILLE = 0x28_00;

const CUT = 0.618;

const MOONS = [
  { x: -0.511, y: -0.458, radius: 0.351 },
  { x: 0.415, y: -0.553, radius: 0.447 },
  { x: 0.415, y: 0.553, radius: 0.447 },
  { x: -0.511, y: 0.458, radius: 0.351 },
] as const;

export const MARK_MOONS = MOONS.length;

function moonAt(x: number, y: number): number {
  return MOONS.findIndex((moon) => {
    const nx = (x - moon.x) / moon.radius;
    const ny = (y - moon.y) / moon.radius;
    const side = CUT * Math.SQRT1_2;

    return (
      Math.hypot(nx, ny) <= 1 &&
      Math.hypot(nx + Math.sign(moon.x) * side, ny + Math.sign(moon.y) * side) >= CUT
    );
  });
}

interface MarkRun {
  readonly text: string;
  readonly moon: number;
}

function markRow(row: number): readonly MarkRun[] {
  const runs: MarkRun[] = [];

  for (let column = 0; column < COLUMNS; column += 1) {
    let dots = 0;
    let moon = -1;

    DOTS.forEach((pair, down) => {
      pair.forEach((dot, across) => {
        const hit = moonAt(
          (column * 2 + across + 0.5) / COLUMNS - 1,
          (row * 4 + down + 0.5) / (ROWS * 2) - 1,
        );

        if (hit === -1) return;
        dots |= dot;
        moon = hit;
      });
    });
    const character = dots === 0 ? " " : String.fromCodePoint(BRAILLE + dots);
    const last = runs.at(-1);

    if (last?.moon === moon) runs[runs.length - 1] = { moon, text: last.text + character };
    else runs.push({ moon, text: character });
  }

  return runs;
}

export const MARK: readonly (readonly MarkRun[])[] = Array.from({ length: ROWS }, (_, row) =>
  markRow(row),
);
