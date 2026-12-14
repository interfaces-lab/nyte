import { create, defineConsts, defineMarker, defineVars } from "@stylexjs/stylex";

export const gaps = defineConsts({ section: "24px" });

export const colors = defineVars({ ink: "black" });

export const wrappedConsts: { readonly wide: string; readonly narrow: string } = defineConsts({
  wide: "640px",
  narrow: "360px",
});

export const rowMarker = defineMarker();

export const rhythm = { section: "24px", heading: "8px" };

export const NARROW = "@container (max-width: 560px)";

export const PREVIEW_LINES = 3;

const shared = create({ ring: { outlineWidth: 1 } });

export const ring = shared.ring;

const inset = { block: "4px" };

const steps = defineConsts({ tight: "2px" });

export { inset, steps };

export function lineHeight(): string {
  return "18px";
}
