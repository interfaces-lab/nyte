import { memberHandle, numberLiteral, stringLiteral } from "../../shared/stylex-styles.js";
import { RADIUS_STEPS, SCHEMA_MODULE, SCHEMA_PATH, styleRule } from "../scale.js";

const RADIUS_HANDLE = "\u0001";

const LENGTH_HANDLE = "\u0002";

const OTHER_EXPRESSION = "\u0003";

const LENGTH_GROUPS = new Set(["space", "strokeWidth"]);

const namesRadius = (found) =>
  found !== null && (found.group === "radius" || /radius/i.test(found.key));

const placeholder = (node) => {
  const found = memberHandle(node);

  if (namesRadius(found)) return RADIUS_HANDLE;

  return found !== null && LENGTH_GROUPS.has(found.group) ? LENGTH_HANDLE : OTHER_EXPRESSION;
};

const ALLOWED_PART = new RegExp(
  `calc\\(|[()+\\-*/]|${RADIUS_HANDLE}|${LENGTH_HANDLE}|\\b0\\b|\\s+`,
  "g",
);

const valueText = (node) => {
  if (stringLiteral(node)) return node.value;

  if (node.type !== "TemplateLiteral") return null;

  return node.quasis
    .map((quasi, index) => {
      const expression = node.expressions[index];

      return (quasi.value.cooked ?? "") + (expression ? placeholder(expression) : "");
    })
    .join("");
};

const passes = (node) => {
  if (node.type === "Literal" && node.value === null) return true;

  if (numberLiteral(node)) return node.value === 0;

  if (node.type === "ConditionalExpression") {
    return passes(node.consequent) && passes(node.alternate);
  }

  if (namesRadius(memberHandle(node))) return true;

  const text = valueText(node);

  if (text === null) return false;

  return (
    text.trim() === "inherit" ||
    (text.replaceAll(ALLOWED_PART, "") === "" &&
      (!text.includes(LENGTH_HANDLE) || text.includes("calc(")))
  );
};

const pixels = (node) => {
  if (numberLiteral(node)) return [node.value];

  const text = valueText(node) ?? "";

  return [...text.matchAll(/(\d*\.?\d+)px\b/g)].map((match) => Number(match[1]));
};

const SCALE = [...RADIUS_STEPS].filter(([, name]) => name !== "radius.pill");

const nearestRadius = (px) => {
  const exact = RADIUS_STEPS.get(px);

  if (exact) return exact;
  const below = SCALE.findLast(([step]) => step < px);
  const above = SCALE.find(([step]) => step > px);

  if (above === undefined) return `${below[1]} (${below[0]}), or radius.pill for a capsule`;

  if (below === undefined) return `0 or ${above[1]} (${above[0]})`;

  return `${below[1]} (${below[0]}) or ${above[1]} (${above[0]})`;
};

const PASSING =
  "A component's own radius handle (row.radius, menu.itemRadius), 0, inherit, and a calc() " +
  "over radius handles with space or strokeWidth handles also pass.";

const radiusMessage = (context, property, node) => {
  if (passes(node)) return null;
  const written = `"${property}: ${context.sourceCode.getText(node)}"`;
  const offScale = pixels(node).find((px) => px !== 0);

  if (offScale !== undefined) {
    return (
      `${written} is a raw radius: the radius scale owns corners. Use ${nearestRadius(offScale)} ` +
      `from ${SCHEMA_MODULE}. ${PASSING}`
    );
  }

  if ((valueText(node) ?? "").includes("%")) {
    return `${written} rounds by percentage. Use radius.pill from ${SCHEMA_MODULE} for a circle or capsule.`;
  }

  return (
    `${written} is not a radius decision. Use radius.indicator, radius.control, radius.card, ` +
    `radius.surface, or radius.pill from ${SCHEMA_MODULE}, written in place. ${PASSING} ` +
    `Name a new radius in ${SCHEMA_PATH} only if the design calls for one.`
  );
};

const RADIUS_PROPERTY = /^border\w*Radius$/;

export default styleRule(
  "Write StyleX border radii with the radius handles.",
  (key) => RADIUS_PROPERTY.test(key),
  radiusMessage,
);
