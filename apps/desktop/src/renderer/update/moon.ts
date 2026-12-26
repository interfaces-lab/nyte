export const FULL = Math.PI;

export const NEW = 2 * Math.PI;

const CUT = 0.618;

interface Ink {
  readonly shadow: string;
  readonly edge: string;
}

export const INK: Readonly<Record<"light" | "dark", Ink>> = {
  light: { shadow: "rgb(24 34 78 / 0.17)", edge: "rgb(100 127 203 / 0.5)" },
  dark: { shadow: "rgb(3 6 18 / 0.26)", edge: "rgb(193 208 246 / 0.3)" },
};

export interface Shadow {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
}

const between = (from: number, to: number, at: number): number => from + (to - from) * at;

/**
 * The shadow over a window of `width` by `height`, or `undefined` when the moon is `FULL`. It is the
 * circle Nyte's mark takes out of each moon: it comes in over the top right corner, covers the window
 * at `NEW`, and leaves by the bottom left.
 */
export function shadowAt(phase: number, width: number, height: number): Shadow | undefined {
  const waning = phase > FULL;
  const lit = waning ? 2 - phase / Math.PI : phase / Math.PI;

  if (lit >= 1) return undefined;
  const moon = Math.hypot(width, height) * 0.51;
  const early = Math.min(1, lit * 2);
  const late = Math.max(0, lit * 2 - 1);
  const away = (between(0, CUT, early) + late * (2 - CUT)) * Math.SQRT1_2 * moon;
  const side = waning ? 1 : -1;

  return {
    x: width / 2 + side * away,
    y: height / 2 - side * away,
    radius: (between(1, CUT, early) + late * (1 - CUT)) * moon,
  };
}
