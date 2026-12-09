import {
  APP_SCHEMA_PATH,
  SCHEMA_MODULE,
  SCHEMA_PATH,
  SPACE_STEPS,
  SPACING_PROPERTIES,
  styleValueRule,
} from "../scale.js";

const spaceHandle = (px, negative) =>
  negative ? `calc(\${space.${SPACE_STEPS.get(px)}} * -1)` : `space.${SPACE_STEPS.get(px)}`;

const spacingMessage = (property, value) => {
  const magnitude = Math.abs(value);
  const negative = value < 0;
  const written = `"${property}: ${value}"`;

  if (SPACE_STEPS.has(magnitude)) {
    return (
      `${written} is a raw length: the space scale owns spacing. ` +
      `Use ${spaceHandle(magnitude, negative)} from ${SCHEMA_MODULE}.`
    );
  }

  const steps = [...SPACE_STEPS.keys()];
  const top = steps.at(-1);

  if (magnitude > top) {
    return (
      `${written} is past the space scale, which stops at space.s8 (${top}). Use the named ` +
      `measurement for this layout from ${SCHEMA_MODULE} or ${APP_SCHEMA_PATH}. Name a ` +
      `new one in ${SCHEMA_PATH}, or ${APP_SCHEMA_PATH} for app layout, only if the ` +
      `design calls for this length.`
    );
  }

  const nearest = [
    steps.findLast((step) => step < magnitude),
    steps.find((step) => step > magnitude),
  ].flatMap((step) =>
    step === undefined ? [] : [`${spaceHandle(step, negative)} (${negative ? -step : step})`],
  );

  return (
    `${written} is off the space scale, which owns spacing. Use ${nearest.join(" or ")} ` +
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
