import {
  eachStyleBody,
  eachStyleMember,
  keyName,
  stringLiteral,
  styleText,
} from "../../shared/stylex-styles.js";

const PHYSICAL_KEYS = new Map([
  ["marginLeft", "marginInlineStart"],
  ["marginRight", "marginInlineEnd"],
  ["paddingLeft", "paddingInlineStart"],
  ["paddingRight", "paddingInlineEnd"],
  ["borderLeft", "borderInlineStart"],
  ["borderRight", "borderInlineEnd"],
  ["borderLeftWidth", "borderInlineStartWidth"],
  ["borderLeftStyle", "borderInlineStartStyle"],
  ["borderLeftColor", "borderInlineStartColor"],
  ["borderRightWidth", "borderInlineEndWidth"],
  ["borderRightStyle", "borderInlineEndStyle"],
  ["borderRightColor", "borderInlineEndColor"],
  ["left", "insetInlineStart"],
  ["right", "insetInlineEnd"],
  ["borderTopLeftRadius", "borderStartStartRadius"],
  ["borderTopRightRadius", "borderStartEndRadius"],
  ["borderBottomLeftRadius", "borderEndStartRadius"],
  ["borderBottomRightRadius", "borderEndEndRadius"],
]);

const PHYSICAL_VALUES = new Map([
  [
    "textAlign",
    new Map([
      ["left", "start"],
      ["right", "end"],
    ]),
  ],
  [
    "float",
    new Map([
      ["left", "inline-start"],
      ["right", "inline-end"],
    ]),
  ],
  [
    "clear",
    new Map([
      ["left", "inline-start"],
      ["right", "inline-end"],
    ]),
  ],
]);

const INLINE_ANCHORS = new Set(["insetInlineStart", "insetInlineEnd"]);

const leafStrings = (node) => {
  if (node.type !== "ObjectExpression") return styleText(node);

  return node.properties.flatMap((member) =>
    member.type === "Property" ? leafStrings(member.value) : [],
  );
};

const siblingText = (object, name) => {
  const sibling = object.properties.find(
    (member) => member.type === "Property" && keyName(member.key, member.computed) === name,
  );

  return sibling === undefined ? "" : styleText(sibling.value).join("");
};

const shifts = (length) => length !== undefined && !/^[-+]?0(?:\.0+)?[a-z%]*$/i.test(length);

const translatesInline = (object) =>
  shifts(siblingText(object, "translate").trim().split(/\s+/)[0] || undefined) ||
  shifts(/\btranslate(?:X|3d)?\(\s*([^,)\s]+)/i.exec(siblingText(object, "transform"))?.[1]);

const centres = (member, object) =>
  stringLiteral(member.value) && member.value.value === "50%" && translatesInline(object);

export default {
  meta: { docs: { description: "Write StyleX sides with logical properties and values." } },
  create(context) {
    return eachStyleBody((style) =>
      eachStyleMember(style, (member, object, _guarded, key) => {
        if (key === null) return;
        const logical = PHYSICAL_KEYS.get(key);

        if (logical !== undefined) {
          if (key === "left" && centres(member, object)) return;
          context.report({
            node: member,
            message: `"${key}" is a physical side, so it stays put in a right-to-left layout. Use ${logical}. ${
              key === "left"
                ? `To centre, keep left: "50%" beside a translate of -50%, which is symmetric. `
                : ""
            }If this side is physical by design, disable the rule on this line and say why.`,
          });

          return;
        }

        if (INLINE_ANCHORS.has(key) && centres(member, object)) {
          context.report({
            node: member,
            message:
              `"${key}: 50%" flips to the other side in a right-to-left layout, but its ` +
              `translate does not, so the element lands a full width off centre. Centre with ` +
              `left: "50%" and the same translate, which is symmetric.`,
          });

          return;
        }

        const values = PHYSICAL_VALUES.get(key);

        if (values === undefined) return;
        const physical = leafStrings(member.value).find((text) => values.has(text));

        if (physical === undefined) return;
        context.report({
          node: member,
          message:
            `"${key}: ${physical}" is a physical side, so it stays put in a right-to-left ` +
            `layout. Use ${key}: "${values.get(physical)}".`,
        });
      }),
    );
  },
};
