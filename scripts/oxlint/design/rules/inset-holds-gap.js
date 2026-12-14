import { eachStyleBody, keyName, stringLiteral } from "../../shared/stylex-styles.js";
import { SCHEMA_MODULE, SPACE_STEPS } from "../scale.js";

const STEP_PX = new Map([...SPACE_STEPS].map(([px, step]) => [step, px]));

const SURFACE_PROPERTIES = ["backgroundColor", "background"];

const CLEAR_SURFACES = new Set(["transparent", "none", "inherit", "initial", "unset"]);

const AXIS_GAPS = { block: ["rowGap", "gap"], inline: ["columnGap", "gap"] };

const AXIS_SIDES = {
  block: [
    ["paddingBlockStart", "paddingTop", "paddingBlock", "padding"],
    ["paddingBlockEnd", "paddingBottom", "paddingBlock", "padding"],
  ],
  inline: [
    ["paddingInlineStart", "paddingLeft", "paddingInline", "padding"],
    ["paddingInlineEnd", "paddingRight", "paddingInline", "padding"],
  ],
};

const readDefault = (node) => {
  if (node?.type !== "ObjectExpression") return node;

  return node.properties.find(
    (member) => member.type === "Property" && keyName(member.key, member.computed) === "default",
  )?.value;
};

const readSpacePx = (node) => {
  const value = readDefault(node);

  if (value?.type === "Literal" && value.value === 0) return 0;

  if (
    value?.type !== "MemberExpression" ||
    value.computed ||
    value.object.type !== "Identifier" ||
    value.object.name !== "space" ||
    value.property.type !== "Identifier"
  ) {
    return null;
  }

  return STEP_PX.get(value.property.name) ?? null;
};

const readText = (member) => {
  const value = readDefault(member?.value);

  return stringLiteral(value) ? value.value : null;
};

const describe = (px) => (px === 0 ? "0" : `space.${SPACE_STEPS.get(px)} (${px})`);

const findFirst = (declared, names) => {
  const name = names.find((candidate) => declared.has(candidate));

  return name === undefined ? null : declared.get(name);
};

const readAxes = (declared) => {
  const display = readText(declared.get("display")) ?? "";

  if (display.includes("grid")) return ["block", "inline"];

  if (!display.includes("flex")) return [];

  return (readText(declared.get("flexDirection")) ?? "row").startsWith("column")
    ? ["block"]
    : ["inline"];
};

const checkAxis = (context, declared, axis) => {
  const gap = readSpacePx(findFirst(declared, AXIS_GAPS[axis])?.value);

  if (!gap) return;

  for (const names of AXIS_SIDES[axis]) {
    const side = findFirst(declared, names);
    const inset = readSpacePx(side?.value);

    if (inset === null || inset >= gap) continue;
    context.report({
      node: side,
      message:
        `This surface insets its content by ${describe(inset)} but spaces its items ` +
        `${describe(gap)} apart on the same axis, so the edge binds tighter than the group ` +
        `and the first item reads closer to the edge than to its neighbour. Pad at least ` +
        `${describe(gap)}, or tighten the gap, with the space handles from ${SCHEMA_MODULE}.`,
    });

    return;
  }
};

const inspect = (context, style) => {
  if (style?.type !== "ObjectExpression") return;
  const declared = new Map();

  for (const member of style.properties) {
    const key = member.type === "Property" ? keyName(member.key, member.computed) : null;

    if (key !== null) declared.set(key, member);
  }

  const painted = SURFACE_PROPERTIES.some((property) => {
    const member = declared.get(property);

    if (member === undefined) return false;
    const value = readDefault(member.value);

    return value != null && !(stringLiteral(value) && CLEAR_SURFACES.has(value.value));
  });

  if (!painted) return;

  for (const axis of readAxes(declared)) checkAxis(context, declared, axis);
};

export default {
  meta: {
    docs: {
      description:
        "A painted container pads at least as much as the gap between its items on that axis.",
    },
  },
  create(context) {
    return eachStyleBody((style) => inspect(context, style));
  },
};
