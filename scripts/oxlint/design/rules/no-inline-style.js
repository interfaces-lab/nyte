import { keyName, numberLiteral, stringLiteral } from "../../shared/stylex-styles.js";
import { elementName, readName } from "../../shared/jsx.js";
import {
  BOX_HANDLES,
  SCHEMA_MODULE,
  SIZE_PROPERTIES,
  SPACE_STEPS,
  SPACING_PROPERTIES,
  VARS_MODULE,
  colorHandles,
  either,
} from "../scale.js";

const MOTION_ROOTS = new Set(["motion", "m"]);

const COLOR =
  /^(?:#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})|(?:rgba?|hsla?|hwb|oklch|oklab|lab|lch|color)\(.+\))$/i;

const fixedValue = (node) => {
  if (stringLiteral(node) || numberLiteral(node)) return node.value;

  if (node.type === "UnaryExpression" && node.operator === "-" && numberLiteral(node.argument)) {
    return -node.argument.value;
  }

  if (node.type === "TemplateLiteral" && node.expressions.length === 0) {
    return node.quasis[0]?.value.cooked ?? undefined;
  }

  return undefined;
};

const pixels = (value) => {
  if (typeof value === "number") return value;
  const match = /^\s*(-?\d+(?:\.\d+)?)(px)?\s*$/.exec(value);

  return match && (match[2] || match[1] === "0") ? Number(match[1]) : null;
};

const spaceHint = (px) => {
  const magnitude = Math.abs(px);

  if (SPACE_STEPS.has(magnitude)) {
    return px < 0
      ? `calc(\${space.${SPACE_STEPS.get(magnitude)}} * -1)`
      : `space.${SPACE_STEPS.get(magnitude)}`;
  }

  const steps = [...SPACE_STEPS.keys()];
  const nearest = [
    steps.findLast((step) => step < magnitude),
    steps.find((step) => step > magnitude),
  ]
    .filter((step) => step !== undefined)
    .map((step) => `space.${SPACE_STEPS.get(step)} (${step})`);

  return `the nearest space step, ${nearest.join(" or ")},`;
};

const tokenHint = (key, value) => {
  const px = pixels(value);

  if (SPACING_PROPERTIES.has(key) && px !== null && px !== 0) {
    return ` and write it with ${spaceHint(px)} from ${SCHEMA_MODULE}`;
  }

  if (SIZE_PROPERTIES.has(key) && px !== null) {
    const handles = BOX_HANDLES.filter(([size]) => size === px).map(([, handle]) => handle);

    if (handles.length > 0) return ` and write it with ${either(handles)} from ${SCHEMA_MODULE}`;
  }

  if (typeof value === "string" && COLOR.test(value.trim())) {
    return ` and write it with ${colorHandles(key)} from ${VARS_MODULE}`;
  }

  return "";
};

const shown = (value) => (typeof value === "string" ? JSON.stringify(value) : String(value));

const elementRoot = (attribute) => {
  const name = attribute.parent?.name;

  if (!name) return undefined;
  const full = elementName(name);

  return typeof full === "string" ? full.split(".")[0] : undefined;
};

export default {
  meta: {
    docs: {
      description: "Keep fixed values out of JSX style props; StyleX create() styles own them.",
    },
  },
  create(context) {
    return {
      JSXAttribute(node) {
        if (readName(node.name) !== "style") return;
        const style = node.value?.type === "JSXExpressionContainer" ? node.value.expression : null;

        if (style?.type !== "ObjectExpression" || MOTION_ROOTS.has(elementRoot(node))) return;

        for (const member of style.properties) {
          if (member.type !== "Property") continue;
          const key = keyName(member.key, member.computed);

          if (key === null || key.startsWith("--")) continue;
          const value = fixedValue(member.value);

          if (value === undefined) continue;
          context.report({
            node: member,
            message:
              `style sets ${key} to the fixed value ${shown(value)}, which skips the tokens and ` +
              `the design lint rules. Move it into a StyleX create() style applied with ` +
              `props()${tokenHint(key, value)}. Keep style for values computed at runtime.`,
          });
        }
      },
    };
  },
};
