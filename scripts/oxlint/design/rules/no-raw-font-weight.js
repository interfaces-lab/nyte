import { namesProperty, numberLiteral, stringLiteral } from "../../shared/stylex-styles.js";
import { TOKENS_PATH, VARS_MODULE, VARS_PATH, eachCreatedStyle } from "../scale.js";

const WEIGHT_HANDLES = new Map([
  [400, "type.weightRegular"],
  [450, "type.weightSemimedium"],
  [500, "type.weightMedium"],
  [600, "type.weightSemibold"],
]);

const weightValue = (node) => {
  if (numberLiteral(node)) return node.value;

  if (stringLiteral(node) && /^\d+$/.test(node.value)) return Number(node.value);

  return null;
};

export default {
  meta: { docs: { description: "Write StyleX font weights with the type.weight* handles." } },
  create(context) {
    return eachCreatedStyle(namesProperty, (property, value, member) => {
      if (property !== "fontWeight") return;
      const weight = weightValue(value);

      if (weight === null) return;
      const handle = WEIGHT_HANDLES.get(weight);

      const nearest = [...WEIGHT_HANDLES.keys()].reduce((best, step) =>
        Math.abs(step - weight) < Math.abs(best - weight) ? step : best,
      );

      context.report({
        node: member,
        message:
          `"fontWeight: ${weight}" is a raw weight: type.weight* owns weight, so it follows ` +
          `the UI font. ${
            handle
              ? `Use ${handle} from ${VARS_MODULE}.`
              : `Use the nearest, ${WEIGHT_HANDLES.get(nearest)} (${nearest}), from ` +
                `${VARS_MODULE}. Add a weight to ${TOKENS_PATH} with a handle in ${VARS_PATH} ` +
                `only if the design calls for one.`
          }`,
      });
    });
  },
};
