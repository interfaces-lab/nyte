const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

const CELLS = 5;

const PITCH = 3;

const INSET = 1;

/** One frame's side in viewBox units. */
export const SPINNER_SIZE = CELLS * PITCH + INSET;

export const SPINNER_FRAME_COUNT = 16;

export const SPINNER_FRAME_MS = 100;

export const SPINNER_LOOP_MS = SPINNER_FRAME_COUNT * SPINNER_FRAME_MS;

/** The frame shown when motion is reduced. */
export const SPINNER_STILL_FRAME = 6;

/** The earthshine drawn under the lit cells, at this opacity. */
export const SPINNER_EARTHSHINE = 0.22;

const DISC = Array.from({ length: CELLS * CELLS }, (_, index) => {
  const x = index % CELLS;
  const y = Math.floor(index / CELLS);
  const nx = (x + 0.5 - CELLS / 2) / (CELLS / 2);
  const ny = (y + 0.5 - CELLS / 2) / (CELLS / 2);

  return { x, y, nx, ny, depth: 1 - nx * nx - ny * ny };
}).filter((cell) => cell.depth > 0);

const FRAMES = Array.from({ length: SPINNER_FRAME_COUNT }, (_, frame) => frame);

const square = (offset: number) => (cell: { readonly x: number; readonly y: number }) =>
  `M${offset + INSET + cell.x * PITCH} ${INSET + cell.y * PITCH}h${PITCH - 1}v${PITCH - 1}h-${PITCH - 1}z`;

const lit = (frame: number) => {
  const angle = (frame / SPINNER_FRAME_COUNT) * Math.PI * 2;

  return DISC.filter((cell) => {
    const shade =
      Math.sin(angle) * cell.nx - 0.18 * cell.ny - Math.cos(angle) * Math.sqrt(cell.depth);

    return shade * 16 > BAYER[(cell.y % 4) * 4 + (cell.x % 4)] + 0.5;
  });
};

/** The whole disc of one frame, at the frame's own origin. */
export const SPINNER_DISC = DISC.map(square(0)).join("");

/** The lit cells of each frame, each at the frame's own origin. */
export const SPINNER_LIT_FRAMES = FRAMES.map((frame) => lit(frame).map(square(0)).join(""));

/** Every frame's disc side by side, for a sprite strip. */
export const SPINNER_DISC_STRIP = FRAMES.flatMap((frame) =>
  DISC.map(square(frame * SPINNER_SIZE)),
).join("");

/** Every frame's lit cells side by side, for a sprite strip. */
export const SPINNER_LIT_STRIP = FRAMES.flatMap((frame) =>
  lit(frame).map(square(frame * SPINNER_SIZE)),
).join("");
