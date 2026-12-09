import { namesProperty, styleText } from "../../shared/stylex-styles.js";
import { ROLES_PATH, VARS_MODULE, VARS_PATH, colorHandles, eachCreatedStyle } from "../scale.js";

export default {
  meta: { docs: { description: "Keep light-dark() pairs in the token layer." } },
  create(context) {
    return eachCreatedStyle(namesProperty, (property, value, member) => {
      if (!styleText(value).some((text) => /light-dark\(/i.test(text))) return;
      context.report({
        node: member,
        message:
          `"${property}" writes a light-dark() pair in a component: the roles own dark ` +
          `mode, and appearances and tinted scopes only retint a role. Use ` +
          `${colorHandles(property)} from ${VARS_MODULE}. Add the pair to ${ROLES_PATH} with ` +
          `a handle in ${VARS_PATH} only if no role matches.`,
      });
    });
  },
};
