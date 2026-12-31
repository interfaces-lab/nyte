import {
  keyName,
  memberHandle,
  styleBody,
  styleText,
  valueParts,
} from "../../shared/stylex-styles.js";
import { VARS_MODULE, styleRule } from "../scale.js";

const INK_PROPERTIES = new Set(["color", "caretColor", "textDecorationColor"]);

const STROKE_PROPERTY =
  /^(?:border(?:Top|Right|Bottom|Left|Block|Inline)?(?:Start|End)?(?:Color)?|outline(?:Color)?)$/;

const propertyKind = (property) => {
  if (INK_PROPERTIES.has(property)) return "ink";

  if (STROKE_PROPERTY.test(property)) return "stroke";

  return property === "backgroundColor" ? "fill" : null;
};

const governsColor = (key) => propertyKind(key) !== null;

const roleFamily = (role) => {
  if (role.startsWith("content")) return "ink";

  return role.startsWith("stroke") ? "stroke" : "fill";
};

const ROLE_VARIABLE = /var\(\s*--nyte-((?:content|stroke|fill|bg)-[\w-]+)/g;

const camel = (kebab) => kebab.replaceAll(/-(\w)/g, (_, letter) => letter.toUpperCase());

const variableRoles = (text) => [...text.matchAll(ROLE_VARIABLE)].map((match) => camel(match[1]));

const rolesIn = (node) =>
  valueParts(node).flatMap((part) => {
    const found = memberHandle(part);

    return found?.group === "role" ? [found.key] : styleText(part).flatMap(variableRoles);
  });

const findBox = (member) => {
  let object = member.parent;

  while (object.parent?.type === "Property") {
    const key = keyName(object.parent.key, object.parent.computed);
    const condition = key === null || key === "default" || /^:(?!:)|^@/.test(key);

    if (!condition && !governsColor(key)) return object;
    object = object.parent.parent;
  }

  return object;
};

const ownValues = (context, box) =>
  new Map(
    box.properties
      .filter((member) => member.type === "Property")
      .map((member) => [
        keyName(member.key, member.computed),
        context.sourceCode.getText(member.value),
      ]),
  );

const HAIRLINE = new Set(["strokeWidth.hairline", "space.px", "1", '"1px"']);

const THICKNESS = ["width", "height", "inlineSize", "blockSize"];

const readMark = (context, box) => {
  const values = ownValues(context, box);

  if (values.get("borderRadius") === "radius.pill") return "dot";

  return THICKNESS.some((key) => HAIRLINE.has(values.get(key))) ? "line" : null;
};

const siblingStyles = (box) => {
  const style = box.parent;

  if (style?.type !== "Property" || style.parent.parent?.type !== "CallExpression") return [];

  return style.parent.properties
    .filter((member) => member !== style && member.type === "Property")
    .map((member) => styleBody(member.value))
    .filter((body) => body?.type === "ObjectExpression");
};

const variantMark = (context, box, property, family) => {
  const values = ownValues(context, box);

  if (![...values.keys()].every((key) => key !== null && governsColor(key))) return null;

  return (
    siblingStyles(box)
      .filter((sibling) =>
        sibling.properties.some(
          (member) =>
            member.type === "Property" &&
            keyName(member.key, member.computed) === property &&
            rolesIn(member.value).some((role) => roleFamily(role) === family),
        ),
      )
      .map((sibling) => readMark(context, sibling))
      .find((mark) => mark !== null) ?? null
  );
};

const MARK_FILLS = { line: new Set(["stroke", "ink"]), dot: new Set(["ink"]) };

const allowed = (context, property, role, member) => {
  const kind = propertyKind(property);
  const family = roleFamily(role);

  if (family === kind) return true;

  if (kind !== "fill") return false;
  const box = findBox(member);
  const mark = readMark(context, box) ?? variantMark(context, box, property, family);

  return mark !== null && MARK_FILLS[mark].has(family);
};

const ROLES_FOR = {
  ink: "a content role: role.contentPrimary, role.contentSecondary, role.contentTertiary, role.contentQuaternary, or role.contentAccent",
  stroke:
    "a stroke role: role.strokePrimary, role.strokeSecondary, role.strokeTertiary, role.strokeQuaternary, or role.strokeAccent",
  fill: "a bg, fill, material, layer, or button role (role.bgElevated, role.fillTertiary, role.surfaceMaterial, role.layerHover, role.buttonFill), role.chartSeries, or role.windowWash",
};

const FAMILY_NAME = { ink: "a content role", stroke: "a stroke role", fill: "a fill role" };

const MARKS =
  "A mark is the exception: a box one hairline thick (strokeWidth.hairline, space.px, or 1) " +
  "fills with a stroke or content role, and a dot rounded with radius.pill fills with a content " +
  "role, as does a colour-only variant in the same create() as a mark filled from that family.";

const PASSING = "currentColor, transparent, inherit, and color-mix() over those roles also pass.";

const colorMessage = (context, property, value, member) => {
  const wrong = rolesIn(value).find((role) => !allowed(context, property, role, member));

  if (wrong === undefined) return null;
  const kind = propertyKind(property);

  return `"${property}" takes ${ROLES_FOR[kind]}; role.${wrong} is ${FAMILY_NAME[roleFamily(wrong)]}. Use the role from ${VARS_MODULE} made for this property. ${PASSING}${kind === "fill" ? ` ${MARKS}` : ""}`;
};

export default styleRule(
  "Give each colour property the role family made for it.",
  governsColor,
  colorMessage,
);
