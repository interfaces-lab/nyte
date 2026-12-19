import { styleText } from "../../shared/stylex-styles.js";
import { eachCreatedStyle } from "../scale.js";

const SMALL_CAPS = /\b(?:all-)?(?:small|petite)-caps\b|\btitling-caps\b/i;

const CAPS = new Map([
  ["textTransform", /\buppercase\b/i],
  ["fontVariant", SMALL_CAPS],
  ["fontVariantCaps", SMALL_CAPS],
]);

export default {
  meta: { docs: { description: "Write labels in their own case, not forced capitals." } },
  create(context) {
    return eachCreatedStyle(
      (key) => CAPS.has(key),
      (property, value, member) => {
        if (!styleText(value).some((text) => CAPS.get(property).test(text))) return;
        context.report({
          node: member,
          message:
            `"${property}" forces capitals. Write the words in sentence case or Title Case. ` +
            `To make a label stand out, give it its own place, a larger text.* preset or ` +
            `type.weightMedium instead.`,
        });
      },
    );
  },
};
