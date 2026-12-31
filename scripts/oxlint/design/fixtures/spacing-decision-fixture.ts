import { create } from "@stylexjs/stylex";

declare const space: Record<"px" | "s0_5" | "s1" | "s1_5" | "s2" | "s2_5", string>;

declare const gap: Record<"icon" | "controls", string>;

declare const inset: Record<"rowBlock" | "rowInline", string>;

declare const row: { gap: string };

declare const open: boolean;

/**
 * Every value here is deliberate. `spacing-decision.test.mjs` asserts the exact set
 * of lines the rule reports.
 */
export const styles = create({
  namedGap: { gap: gap.controls },
  componentGap: { gap: row.gap },
  hairlineGap: { columnGap: space.px },
  zeroGap: { gap: 0 },
  namedInset: { padding: `${inset.rowBlock} ${inset.rowInline}` },
  hairlineMargin: { marginBlockStart: space.px },
  nudgeMargin: { marginInlineStart: space.s0_5 },
  negativeMargin: { marginInlineEnd: `calc(${space.s1} * -1)` },
  negativeLeading: { marginBlockEnd: `calc(-1 * ${space.s2})` },
  negativeFromZero: { marginBlockEnd: `calc(0px - ${space.s1})` },
  rawGap: { gap: space.s2 },
  rawGapOffDecision: { gap: space.s2_5 },
  rawColumnGap: { columnGap: space.s1_5 },
  conditionalGap: { gap: open ? gap.icon : space.s1 },
  pseudoGap: { gap: { default: gap.icon, ":hover": space.s1 } },
  rawBlock: { paddingBlock: space.s1 },
  rawInline: { paddingInlineEnd: space.s2 },
  rawShorthand: { padding: `${space.s1} ${space.s2}` },
  rawInCalc: { paddingInlineStart: `calc(${row.gap} + ${space.s2_5})` },
  rawMargin: { marginBlockStart: space.s1 },
  namedMargin: { marginInline: gap.controls },
  positiveCalcMargin: { marginInlineStart: `calc(${space.s1} + ${row.gap})` },
});
