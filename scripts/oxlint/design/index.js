import colorRoleProperty from "./rules/color-role-property.js";
import compositedLoops from "./rules/composited-loops.js";
import controlSize from "./rules/control-size.js";
import disabledInk from "./rules/disabled-ink.js";
import guardedHover from "./rules/guarded-hover.js";
import insetHoldsGap from "./rules/inset-holds-gap.js";
import logicalProperties from "./rules/logical-properties.js";
import materialBlur from "./rules/material-blur.js";
import noAllCaps from "./rules/no-all-caps.js";
import noFadedInk from "./rules/no-faded-ink.js";
import noImportant from "./rules/no-important.js";
import noInlineStyle from "./rules/no-inline-style.js";
import noLightDarkOutsideTokens from "./rules/no-light-dark-outside-tokens.js";
import noRawColors from "./rules/no-raw-colors.js";
import noRawFontWeight from "./rules/no-raw-font-weight.js";
import radiusScale from "./rules/radius-scale.js";
import sizeGrid from "./rules/size-grid.js";
import spacingDecision from "./rules/spacing-decision.js";
import spacingScale from "./rules/spacing-scale.js";
import stylexImportHandles from "./rules/stylex-import-handles.js";
import textPreset from "./rules/text-preset.js";
import touchInTokens from "./rules/touch-in-tokens.js";

export default {
  meta: { name: "nyte-design" },
  rules: {
    "spacing-scale": spacingScale,
    "spacing-decision": spacingDecision,
    "size-grid": sizeGrid,
    "radius-scale": radiusScale,
    "no-raw-colors": noRawColors,
    "color-role-property": colorRoleProperty,
    "no-raw-font-weight": noRawFontWeight,
    "no-light-dark-outside-tokens": noLightDarkOutsideTokens,
    "composited-loops": compositedLoops,
    "control-size": controlSize,
    "touch-in-tokens": touchInTokens,
    "guarded-hover": guardedHover,
    "logical-properties": logicalProperties,
    "no-faded-ink": noFadedInk,
    "disabled-ink": disabledInk,
    "no-inline-style": noInlineStyle,
    "inset-holds-gap": insetHoldsGap,
    "stylex-import-handles": stylexImportHandles,
    "no-important": noImportant,
    "no-all-caps": noAllCaps,
    "material-blur": materialBlur,
    "text-preset": textPreset,
  },
};
