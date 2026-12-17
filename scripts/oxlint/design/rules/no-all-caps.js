import { styleText } from "../../shared/stylex-styles.js";
import { eachCreatedStyle } from "../scale.js";

const CAPS = new Map([
  ["textTransform", /\buppercase\b/i],
  ["fontVariant", /\b(?:all-)?(?:small|petite)-caps\b|\btitling-caps\b/i],
  ["fontVariantCaps", /\b(?:all-)?(?:small|petite)-caps\b|\btitling-caps\b/i],
]);

export default {
  meta: { docs: { description: "Write labels in their own case, not forced capitals." } },
  create(context) {
    return eachCreatedStyle(
      (key) => CAPS.has(key),
      (property, value, member) => {
        const caps = CAPS.get(property);

        if (caps === undefined || !styleText(value).some((text) => caps.test(text))) return;
        context.report({
          node: member,
          message:
            `"${property}" forces capitals, the eyebrow label generated UI reaches for. Write ` +
            `the words in sentence or Title Case, and lead with position, a larger text.* ` +
            `preset or type.weightMedium instead.`,
        });
      },
    );
  },
};
