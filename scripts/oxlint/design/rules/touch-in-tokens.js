import { keyName } from "../../shared/stylex-styles.js";
import {
  APP_TOKENS_PATH,
  SCHEMA_MODULE,
  TOKENS_PATH,
  eachCreatedStyle,
  either,
  takesLength,
} from "../scale.js";

const touchHandles = (property) => {
  if (/gap$/i.test(property)) return ["target.gap", "button.gapMd"];

  if (property.startsWith("padding")) {
    if (/Block|Top|Bottom/.test(property)) return ["menu.itemPaddingBlock"];

    if (/Inline|Left|Right/.test(property)) return ["button.paddingInlineMd"];

    return ["button.paddingInlineMd", "menu.itemPaddingBlock"];
  }

  if (property.startsWith("margin")) return ["target.gap"];

  return ["target.min", "control.heightMd", "row.heightMd"];
};

export default {
  meta: { docs: { description: "Keep coarse-pointer sizes in the tokens." } },
  create(context) {
    return eachCreatedStyle(takesLength, (property, _value, member) => {
      const condition = keyName(member.key, member.computed);

      if (condition === null || !condition.includes("pointer: coarse")) return;
      context.report({
        node: member,
        message:
          `"${property}" sets its own "${condition}" value: the tokens own touch sizing and ` +
          `already grow under a coarse pointer. Use ${either(touchHandles(property))} from ` +
          `${SCHEMA_MODULE}. Add a coarse value to a token in ${TOKENS_PATH}, or ` +
          `${APP_TOKENS_PATH} for app layout, only if no handle covers this measurement.`,
      });
    });
  },
};
