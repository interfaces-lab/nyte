const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

const CELLS = 5;

const PITCH = 3;

const INSET = 1;

/** One frame's side in viewBox units. */
export const SPINNER_SIZE = CELLS * PITCH + INSET;

const DISC = Array.from({ length: CELLS * CELLS }, (_, index) => {
  const x = index % CELLS;
  const y = Math.floor(index / CELLS);
  const nx = (x + 0.5 - CELLS / 2) / (CELLS / 2);
  const ny = (y + 0.5 - CELLS / 2) / (CELLS / 2);

  return { x, y, nx, ny, depth: 1 - nx * nx - ny * ny };
}).filter((cell) => cell.depth > 0);

const FRAMES = Array.from({ length: 16 }, (_, frame) => frame);

const square = (offset: number) => (cell: { readonly x: number; readonly y: number }) =>
  `M${offset + INSET + cell.x * PITCH} ${INSET + cell.y * PITCH}h${PITCH - 1}v${PITCH - 1}h-${PITCH - 1}z`;

const lit = (frame: number) => {
  const angle = (frame / FRAMES.length) * Math.PI * 2;

  return DISC.filter((cell) => {
    const shade =
      Math.sin(angle) * cell.nx - 0.18 * cell.ny - Math.cos(angle) * Math.sqrt(cell.depth);

    return shade * 16 > BAYER[(cell.y % 4) * 4 + (cell.x % 4)] + 0.5;
  });
};

const LIT = FRAMES.map(lit);

/**
 * Each cell of the moon: its top-left corner in viewBox units, and in which of the 16 frames it's
 * lit. Each cell is `SPINNER_CELL` units square.
 */
export const SPINNER_CELLS = DISC.map((cell) => ({
  left: INSET + cell.x * PITCH,
  top: INSET + cell.y * PITCH,
  lit: LIT.map((cells) => cells.includes(cell)),
}));

/** One cell's side in viewBox units. */
export const SPINNER_CELL = PITCH - 1;

/** Every frame's disc side by side, for a sprite strip. */
export const SPINNER_DISC_STRIP = FRAMES.flatMap((frame) =>
  DISC.map(square(frame * SPINNER_SIZE)),
).join("");

/** Every frame's lit cells side by side, for a sprite strip. */
export const SPINNER_LIT_STRIP = LIT.flatMap((cells, frame) =>
  cells.map(square(frame * SPINNER_SIZE)),
).join("");
