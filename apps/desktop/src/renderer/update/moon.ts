const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

export const CELL = 6;

export const FULL = Math.PI;

export const NEW = 2 * Math.PI;

interface Ink {
  readonly shadow: number;
  readonly edge: number;
}

const rgba = (red: number, green: number, blue: number, alpha: number): number =>
  ((Math.round(alpha * 255) << 24) | (blue << 16) | (green << 8) | red) >>> 0;

export const INK: Readonly<Record<"light" | "dark", Ink>> = {
  light: { shadow: rgba(24, 34, 78, 0.17), edge: rgba(100, 127, 203, 0.24) },
  dark: { shadow: rgba(3, 6, 18, 0.26), edge: rgba(193, 208, 246, 0.14) },
};

export interface Moon {
  paint(pixels: Uint32Array, phase: number, ink: Ink): void;
}

/** Draws the spinner's moon over `width` by `height` cells: `FULL` leaves them clear and `NEW` shades them all. */
export function createMoon(width: number, height: number): Moon {
  const radius = Math.hypot(width, height) * 0.82;
  const across = new Float32Array(width * height);
  const depth = new Float32Array(width * height);
  const lean = new Float32Array(width * height);
  const step = new Float32Array(width * height);

  for (let cell = 0; cell < across.length; cell += 1) {
    const column = cell % width;
    const row = Math.floor(cell / width);
    const x = (column + 0.5 - width / 2) / radius;
    const y = (row + 0.5 - height / 2) / radius;

    across[cell] = 1.5 * x;
    lean[cell] = 0.18 * y;
    depth[cell] = Math.sqrt(1 - x * x - y * y);
    step[cell] = (BAYER[(row % 4) * 4 + (column % 4)] ?? 0) + 0.5;
  }

  return {
    paint(pixels, phase, { shadow, edge }) {
      const sin = Math.sin(phase);
      const cos = Math.cos(phase);

      for (let cell = 0; cell < pixels.length; cell += 1) {
        const light =
          (sin * (across[cell] ?? 0) - (lean[cell] ?? 0) - cos * (depth[cell] ?? 0)) * 38 -
          (step[cell] ?? 0);

        pixels[cell] = light <= 0 ? shadow : light < 9 ? edge : 0;
      }
    },
  };
}
