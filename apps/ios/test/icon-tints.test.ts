import { expect, it } from "vitest";
import { iconTints } from "../src/ui/icon-tints.ts";

function luminance(hex: string) {
  const channel = (start: number) => {
    const value = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

for (const [scheme, palette] of Object.entries(iconTints)) {
  for (const [name, { ink, fill }] of Object.entries(palette)) {
    it(`keeps ${scheme} ${name} symbols legible across the tile`, () => {
      const symbol = luminance(ink);
      for (const stop of fill) {
        const background = luminance(stop);
        const contrast =
          scheme === "dark"
            ? (symbol + 0.05) / (background + 0.05)
            : (background + 0.05) / (symbol + 0.05);
        expect(contrast).toBeGreaterThanOrEqual(4.5);
      }
    });
  }
}
