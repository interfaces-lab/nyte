import { create } from "@stylexjs/stylex";

declare const radius: Record<"indicator" | "control" | "card" | "surface" | "pill", string>;

declare const space: Record<"s1" | "s2", string>;

declare const strokeWidth: { hairline: string };

declare const row: { radius: string };

declare const menu: { itemRadius: string; padding: string };

declare const corner: string;

/**
 * Every value here is deliberate. `radius-scale.test.mjs` asserts the exact set
 * of lines the rule reports.
 */
export const styles = create({
  handle: { borderRadius: radius.card },
  componentHandle: { borderRadius: row.radius },
  componentItemHandle: { borderStartStartRadius: menu.itemRadius },
  zero: { borderRadius: 0 },
  inherited: { borderRadius: "inherit" },
  unset: { borderRadius: null },
  nested: { borderRadius: `calc(${radius.surface} - ${space.s1})` },
  nestedHairline: { borderRadius: `calc(${radius.control} + ${strokeWidth.hairline})` },
  corners: { borderRadius: `${radius.surface} ${radius.surface} 0 0` },
  conditional: { borderRadius: { default: radius.indicator, ":is([data-linked])": 0 } },
  chosen: (open: boolean) => ({ borderRadius: open ? radius.card : radius.control }),
  rawSmall: { borderRadius: 2 },
  rawBetween: { borderRadius: 10 },
  rawOnScale: { borderRadius: 8 },
  rawLarge: { borderRadius: 20 },
  rawString: { borderRadius: "6px 6px 0 0" },
  circle: { borderRadius: "50%" },
  spaceAlone: { borderRadius: space.s2 },
  spaceOutsideCalc: { borderRadius: `${space.s2} ${radius.card}` },
  rawInCalc: { borderRadius: `calc(${radius.card} - 2px)` },
  foreignInCalc: { borderRadius: `calc(${radius.card} - ${menu.padding})` },
  variable: { borderRadius: corner },
  longhand: { borderEndEndRadius: 3 },
  conditionalRaw: { borderRadius: { default: radius.indicator, ":hover": 6 } },
});
