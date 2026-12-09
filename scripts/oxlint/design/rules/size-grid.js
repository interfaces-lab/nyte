import {
  APP_SCHEMA_PATH,
  CONTROL_SIZE_MAX,
  CONTROL_SIZE_MIN,
  SCHEMA_PATH,
  SIZE_PROPERTIES,
  styleValueRule,
} from "../scale.js";

const HAIRLINE_SIZES = new Set([1, 1.5]);

export default styleValueRule(
  "Keep StyleX box sizes on the 2px grid.",
  (context, property, value, member) => {
    if (!SIZE_PROPERTIES.has(property)) return;
    const size = Math.abs(value);

    if (HAIRLINE_SIZES.has(size) || size % 2 === 0) return;

    if (size >= CONTROL_SIZE_MIN && size <= CONTROL_SIZE_MAX) return;
    context.report({
      node: member,
      message:
        `"${property}: ${value}" is off the 2px sizing grid, so an odd box centres even ` +
        `content on a half pixel. Use ${Math.floor(size / 2) * 2} or ${Math.ceil(size / 2) * 2}. ` +
        `Name an odd size in ${SCHEMA_PATH}, or ${APP_SCHEMA_PATH} for app layout, ` +
        `only if the design calls for one.`,
    });
  },
);
