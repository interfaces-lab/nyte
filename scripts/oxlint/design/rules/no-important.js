import { namesProperty, styleText } from "../../shared/stylex-styles.js";
import { eachCreatedStyle } from "../scale.js";

export default {
  meta: { docs: { description: "Keep !important out of StyleX styles." } },
  create(context) {
    return eachCreatedStyle(namesProperty, (property, value, member) => {
      if (!styleText(value).some((text) => /!\s*important/i.test(text))) return;
      context.report({
        node: member,
        message:
          `"${property}" uses !important, which beats every cascade layer and every later ` +
          `style. Pass the style that should win last in props(). base.css keeps the only ` +
          `two: [hidden] and the iOS 16px input floor.`,
      });
    });
  },
};
