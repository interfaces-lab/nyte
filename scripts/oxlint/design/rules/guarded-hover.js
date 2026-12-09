import { eachStyleBody, eachStyleMember, guardsHover } from "../../shared/stylex-styles.js";
import { SCHEMA_MODULE } from "../scale.js";

const SELF_HOVER = /^:hover(?![-\w])/;

const DISABLED_STATES = [":disabled", "[data-disabled]", '[aria-disabled="true"]'];

const everyLeafGuarded = (node) => {
  if (node.type === "Literal" && node.value === null) return true;

  if (node.type !== "ObjectExpression") return false;

  return node.properties.every(
    (member) =>
      member.type === "Property" && (guardsHover(member) || everyLeafGuarded(member.value)),
  );
};

const withExclusion = (key, states) => {
  if (states.length === 0) return key;
  const exclusion = `:not(${states.join(", ")})`;
  const pseudoElement = key.indexOf("::");

  return pseudoElement < 0
    ? `${key}${exclusion}`
    : `${key.slice(0, pseudoElement)}${exclusion}${key.slice(pseudoElement)}`;
};

const hoverProblem = (unguarded, missing) => {
  const touch = "applies under a touch pointer, where a tap leaves it stuck";

  const disabled =
    `still matches while the control is disabled, and StyleX compiles a guarded hover to a ` +
    `doubled class (.x.x:hover) that outranks the style's ${missing.join(" and ")} rule`;

  if (missing.length === 0) return touch;

  return unguarded ? `${touch}, and ${disabled}` : disabled;
};

export default {
  meta: {
    docs: { description: "Guard StyleX :hover with media.hover and skip disabled controls." },
  },
  create(context) {
    return eachStyleBody((style) => {
      const keys = [];
      eachStyleMember(style, (_member, _object, _guarded, key) => {
        if (key !== null) keys.push(key);
      });
      const states = DISABLED_STATES.filter((state) => keys.some((key) => key.includes(state)));

      eachStyleMember(style, (member, _object, guarded, key) => {
        if (key === null || !SELF_HOVER.test(key)) return;
        const unguarded = !guarded && !everyLeafGuarded(member.value);
        const exclusions = [...key.matchAll(/:not\(([^)]*)\)/g)].map((match) => match[1]);
        const missing = states.filter((state) => !exclusions.some((not) => not.includes(state)));

        if (!unguarded && missing.length === 0) return;
        context.report({
          node: member,
          message:
            `"${key}" ${hoverProblem(unguarded, missing)}. Write "${withExclusion(key, missing)}": ` +
            `{ [media.hover]: … } with media from ${SCHEMA_MODULE}${
              missing.length === 0 ? "." : `, as Button writes ":hover:not([data-disabled])".`
            }`,
        });
      });
    });
  },
};
