import { memberHandle, valueParts } from "../../shared/stylex-styles.js";
import {
  APP_SCHEMA_PATH,
  HANDLE_PX,
  SCHEMA_MODULE,
  SCHEMA_PATH,
  SPACING_PROPERTIES,
  eachCreatedStyle,
  either,
} from "../scale.js";

const GAP = /^(gap|rowGap|columnGap)$/;

const MARGIN = /^margin/;

const MARGIN_STEPS = new Set(["px", "s0_5"]);

const NAMED_GROUPS = new Set(["gap", "inset"]);

const NEGATIVE_CALC = /calc\(\s*(?:-1\s*\*|0(?:px)?\s*-)|\*\s*-1\s*\)/;

const handles = (node) =>
  valueParts(node)
    .map(memberHandle)
    .filter((found) => found !== null);

const rawStep = ({ group, key }) => group === "space" && key !== "px";

const passesAsMargin = (node) => {
  const negative =
    node.type === "TemplateLiteral" &&
    NEGATIVE_CALC.test(node.quasis.map((quasi) => quasi.value.cooked ?? "").join("x"));

  return handles(node).every(
    ({ group, key }) =>
      !NAMED_GROUPS.has(group) && (group !== "space" || MARGIN_STEPS.has(key) || negative),
  );
};

const decisions = (group, axis = "") =>
  [...HANDLE_PX].filter(([name]) => name.startsWith(`${group}.`) && name.endsWith(axis));

const namesAt = (choices, px) => choices.filter(([, size]) => size === px).map(([name]) => name);

const ESCAPE =
  `or a component or app token such as row.gap or settings.cardGap. If no decision fits, ` +
  `name one in ${SCHEMA_PATH}, or ${APP_SCHEMA_PATH} for app layout.`;

const rawStepMessage = (written, fit, choices) =>
  `${written} picks a raw space step, not a spacing decision. ${fit}Use ` +
  `${either(choices.map(([name, size]) => `${name} (${size})`))} from ${SCHEMA_MODULE}, ${ESCAPE}`;

const paddingAxis = (property) => {
  if (/Block|Top|Bottom/.test(property)) return "Block";

  if (/Inline|Left|Right/.test(property)) return "Inline";

  return undefined;
};

const firstStepPx = (node) => HANDLE_PX.get(`space.${handles(node).find(rawStep).key}`);

const gapMessage = (written, node) => {
  const px = firstStepPx(node);
  const choices = decisions("gap");
  const matches = namesAt(choices, px);
  const fit =
    matches.length > 0
      ? `At ${px}px that is ${either(matches)}, by what the gap separates. `
      : `No gap decision is ${px}px: pick the decision this gap makes and take its value. `;

  return rawStepMessage(written, fit, choices);
};

const paddingMessage = (written, property, node) => {
  const axis = paddingAxis(property);
  const px = firstStepPx(node);
  const choices = decisions("inset", axis);
  const matches = namesAt(choices, px);
  const fit =
    axis === undefined
      ? `Write a block and an inline part, such as \`\${inset.rowBlock} \${inset.rowInline}\`, or split it into paddingBlock and paddingInline. `
      : matches.length > 0
        ? `At ${px}px that is ${either(matches)}, by the box it pads. `
        : `No inset is ${px}px on this axis: pick the box this padding belongs to and take its value. `;

  return rawStepMessage(written, fit, choices);
};

const marginMessage = (written) =>
  `${written} spaces boxes with a margin. Set the space as the parent's gap (gap.*) or the ` +
  `box's padding (inset.*) from ${SCHEMA_MODULE}. A margin takes only space.px, space.s0_5, or ` +
  `a negative calc() over a space handle, for optical alignment.`;

export default {
  meta: {
    docs: {
      description:
        "Write gap and padding with a named spacing decision, and margins only for optical alignment.",
    },
    schema: [
      {
        type: "object",
        properties: { prose: { type: "boolean" } },
        additionalProperties: false,
      },
    ],
  },
  create(context) {
    const prose = context.options[0]?.prose === true;

    return eachCreatedStyle(
      (key) => SPACING_PROPERTIES.has(key),
      (property, value, member) => {
        const written = `"${property}: ${context.sourceCode.getText(value)}"`;

        if (MARGIN.test(property)) {
          if (!prose && !passesAsMargin(value)) {
            context.report({ node: member, message: marginMessage(written) });
          }

          return;
        }

        if (!handles(value).some(rawStep)) return;
        context.report({
          node: member,
          message: GAP.test(property)
            ? gapMessage(written, value)
            : paddingMessage(written, property, value),
        });
      },
    );
  },
};
