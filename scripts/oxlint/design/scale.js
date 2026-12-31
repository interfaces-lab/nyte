import tokenScale from "./design-scale.tokens.json" with { type: "json" };
import { eachStyleBody, keyName, numberLiteral, stringLiteral } from "../shared/stylex-styles.js";

export const SPACE_STEPS = new Map(tokenScale.space);

export const spaceHandle = (px) => {
  const handle = `space.${SPACE_STEPS.get(Math.abs(px))}`;

  return px < 0 ? `calc(\${${handle}} * -1)` : handle;
};

export const nearestSpaceHandles = (px) => {
  const magnitude = Math.abs(px);
  const steps = [...SPACE_STEPS.keys()];

  return [steps.findLast((step) => step < magnitude), steps.find((step) => step > magnitude)]
    .filter((step) => step !== undefined)
    .map((step) => (px < 0 ? -step : step))
    .map((step) => `${spaceHandle(step)} (${step})`)
    .join(" or ");
};

export const HANDLE_PX = new Map([
  ...[...SPACE_STEPS].map(([px, step]) => [`space.${step}`, px]),
  ...tokenScale.spacing.map(([px, name]) => [name, px]),
]);

export const BOX_HANDLES = tokenScale.boxes;

export const RADIUS_STEPS = new Map(tokenScale.radius);

export const either = (items) =>
  items.length < 3 ? items.join(" or ") : `${items.slice(0, -1).join(", ")}, or ${items.at(-1)}`;

export const SPACING_PROPERTIES = new Set([
  "padding",
  "paddingInline",
  "paddingBlock",
  "paddingTop",
  "paddingBottom",
  "paddingLeft",
  "paddingRight",
  "paddingInlineStart",
  "paddingInlineEnd",
  "paddingBlockStart",
  "paddingBlockEnd",
  "margin",
  "marginInline",
  "marginBlock",
  "marginTop",
  "marginBottom",
  "marginLeft",
  "marginRight",
  "marginInlineStart",
  "marginInlineEnd",
  "marginBlockStart",
  "marginBlockEnd",
  "gap",
  "rowGap",
  "columnGap",
]);

export const SIZE_PROPERTIES = new Set([
  "width",
  "height",
  "minWidth",
  "minHeight",
  "maxWidth",
  "maxHeight",
  "inlineSize",
  "blockSize",
]);

export const SCHEMA_PATH = "packages/ui/src/styles/schema.stylex.ts";

export const APP_SCHEMA_PATH = "apps/desktop/src/renderer/theme/schema.stylex.ts";

export const SCHEMA_MODULE = "@nyte-ai/ui/styles/schema.stylex";

export const VARS_MODULE = "@nyte-ai/ui/styles/vars.stylex";

export const VARS_PATH = "packages/ui/src/styles/vars.stylex.ts";

export const TOKENS_PATH = "packages/ui/src/styles/tokens.stylex.ts";

export const ROLES_PATH = "packages/ui/src/styles/roles.stylex.ts";

export const APP_TOKENS_PATH = "apps/desktop/src/renderer/theme/tokens.stylex.ts";

export const colorHandles = (property) => {
  if (property.startsWith("background")) {
    return "a background role such as role.bgBase, role.bgElevated, or role.fillTertiary";
  }

  if (property.startsWith("border") || property.startsWith("outline")) {
    return "a border role such as role.strokeTertiary, role.strokeQuaternary, or role.strokeSecondary";
  }

  if (property === "boxShadow") {
    return "shadow.shadowSm, shadow.shadowLg, or role.strokeTertiary inside an inset ring";
  }

  return "a content role such as role.contentPrimary, role.contentSecondary, or role.contentTertiary";
};

export const takesLength = (key) => SPACING_PROPERTIES.has(key) || SIZE_PROPERTIES.has(key);

const stringLengths = (text) => {
  if (text.includes("(")) return null;
  const lengths = [];

  for (const part of text.trim().split(/\s+/)) {
    if (part === "0") {
      lengths.push(0);
      continue;
    }

    const match = /^(-?\d+(?:\.\d+)?)px$/.exec(part);

    if (match) lengths.push(Number(match[1]));
  }

  return lengths;
};

const lengthValues = (node) => {
  if (numberLiteral(node)) return [node.value];

  if (stringLiteral(node)) return stringLengths(node.value);

  if (node.type === "UnaryExpression" && node.operator === "-") {
    const inner = lengthValues(node.argument);

    return inner === null ? null : inner.map((value) => -value);
  }

  return null;
};

const eachStyleValue = (node, visit, property, governs) => {
  if (node.type === "ArrowFunctionExpression") {
    const body =
      node.body.type === "BlockStatement"
        ? node.body.body.find((statement) => statement.type === "ReturnStatement")?.argument
        : node.body;

    if (body) eachStyleValue(body, visit, property, governs);

    return;
  }

  if (node.type !== "ObjectExpression") return;

  for (const member of node.properties) {
    if (member.type !== "Property") continue;
    const key = keyName(member.key, member.computed);
    const governing = key !== null && governs(key) ? key : property;

    if (
      member.value.type === "ObjectExpression" ||
      member.value.type === "ArrowFunctionExpression"
    ) {
      eachStyleValue(member.value, visit, governing, governs);
      continue;
    }

    if (governing === undefined) continue;
    visit(governing, member.value, member);
  }
};

export const eachCreatedStyle = (governs, visit) =>
  eachStyleBody((style) => {
    if (style) eachStyleValue(style, visit, undefined, governs);
  });

export const styleRule = (description, governs, message) => ({
  meta: { docs: { description } },
  create(context) {
    return eachCreatedStyle(governs, (property, value, member) => {
      const text = message(context, property, value, member);

      if (text !== null) context.report({ node: member, message: text });
    });
  },
});

export const styleValueRule = (description, report) => ({
  meta: { docs: { description } },
  create(context) {
    return eachCreatedStyle(takesLength, (property, value, member) => {
      const values = lengthValues(value);

      if (values === null) return;

      for (const length of values) report(context, property, length, member);
    });
  },
});

export const CONTROL_SIZE_MIN = 14;

export const CONTROL_SIZE_MAX = 36;
