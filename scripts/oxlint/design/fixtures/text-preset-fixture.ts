import { create } from "@stylexjs/stylex";

import { type } from "@nyte-ai/ui/styles/vars.stylex";

/**
 * Every value here is deliberate. `text-preset.test.mjs` asserts the exact set
 * of lines the rule reports.
 */
export const styles = create({
  handPair: { fontSize: type.fontSm, lineHeight: type.leadingSm },
  tracking: { letterSpacing: "0.08em" },
  shorthand: { font: "12px/16px sans-serif" },
  conditional: { fontSize: { default: null, "@media (min-width: 800px)": type.fontLg } },
  dynamic: (size: string) => ({ lineHeight: size }),
  inherited: { font: "inherit", fontSize: "inherit", lineHeight: "inherit" },
  diffsContract: {
    fontSize: "var(--diffs-font-size, inherit)",
    lineHeight: "var(--diffs-line-height)",
  },
  otherVariable: { lineHeight: "var(--nyte-line-height-sm)" },
  weightOnly: { fontWeight: type.weightMedium, fontFamily: type.fontMono },
});
