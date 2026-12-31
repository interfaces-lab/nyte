import { stringLiteral } from "../../shared/stylex-styles.js";
import { styleRule } from "../scale.js";

const TYPE_PROPERTIES = new Set(["font", "fontSize", "lineHeight", "letterSpacing"]);

const DIFFS_VARIABLE = /^var\(--diffs-[\w-]+(?:,[^)]*)?\)$/;

const defersType = (value) =>
  (value.type === "Literal" && value.value === null) ||
  (stringLiteral(value) && (value.value === "inherit" || DIFFS_VARIABLE.test(value.value)));

export default styleRule(
  "Set type with a text.* preset or <Text size>, not by hand.",
  (key) => TYPE_PROPERTIES.has(key),
  (context, property, value) =>
    defersType(value)
      ? null
      : `"${property}" picks type by hand: a text.* preset owns size, line height and ` +
        `letter spacing as one decision. Pass the preset from ` +
        `@nyte-ai/ui/styles/text.stylex before the component's own styles, as ` +
        `props(text.sm, styles.label) or xstyle={[text.sm, styles.label]}, or render ` +
        `<Text size>. Add a preset to packages/ui/src/styles/text.stylex.ts only when ` +
        `three or more places need the same pair.`,
);
