import {
  APP_SCHEMA_PATH,
  SCHEMA_MODULE,
  SCHEMA_PATH,
  SPACE_STEPS,
  SPACING_PROPERTIES,
  nearestSpaceHandles,
  spaceHandle,
  styleValueRule,
} from "../scale.js";

const spacingMessage = (property, value) => {
  const magnitude = Math.abs(value);
  const written = `"${property}: ${value}"`;

  if (SPACE_STEPS.has(magnitude)) {
    return (
      `${written} is a raw length: the space scale owns spacing. ` +
      `Use ${spaceHandle(value)} from ${SCHEMA_MODULE}.`
    );
  }

  const top = Math.max(...SPACE_STEPS.keys());

  if (magnitude > top) {
    return (
      `${written} is past the space scale, which stops at space.s8 (${top}). Use the named ` +
      `measurement for this layout from ${SCHEMA_MODULE} or ${APP_SCHEMA_PATH}. Name a ` +
      `new one in ${SCHEMA_PATH}, or ${APP_SCHEMA_PATH} for app layout, only if the ` +
      `design calls for this length.`
    );
  }

  return (
    `${written} is off the space scale, which owns spacing. Use ${nearestSpaceHandles(value)} ` +
    `from ${SCHEMA_MODULE}. Name a measurement in ${SCHEMA_PATH}, or ${APP_SCHEMA_PATH} ` +
    `for app layout, only if the design calls for a structural value rather than a step.`
  );
};

export default styleValueRule(
  "Write StyleX padding, margin, and gap with the space handles.",
  (context, property, value, member) => {
    if (!SPACING_PROPERTIES.has(property) || value === 0) return;
    context.report({
      node: member,
      message: spacingMessage(property, value),
    });
  },
);
