import { eachStyleBody, keyName } from "../../shared/stylex-styles.js";

const COMPOSITED = new Set(["opacity", "transform", "translate", "rotate", "scale"]);

const listProperties = (node) =>
  node?.type === "ObjectExpression"
    ? node.properties.filter((member) => member.type === "Property")
    : [];

const namesIn = (node) =>
  node?.type === "Identifier"
    ? [node.name]
    : listProperties(node).flatMap((member) => namesIn(member.value));

export default {
  meta: { docs: { description: "Endless animations run on the compositor." } },
  create(context) {
    const frames = new Map();
    const loops = new Set();

    return {
      ...eachStyleBody((style) => {
        const value = (name) =>
          listProperties(style).find((member) => keyName(member.key, member.computed) === name)
            ?.value;

        if (value("animationIterationCount")?.value !== "infinite") return;
        for (const name of namesIn(value("animationName"))) loops.add(name);
      }),
      VariableDeclarator(node) {
        const call = node.init?.type === "CallExpression" ? node.init : undefined;

        if ((call?.callee.property?.name ?? call?.callee.name) === "keyframes") {
          frames.set(node.id.name, call.arguments[0]);
        }
      },
      "Program:exit"() {
        for (const name of loops) {
          for (const frame of listProperties(frames.get(name))) {
            for (const member of listProperties(frame.value)) {
              const property = keyName(member.key, member.computed);

              if (property === null || COMPOSITED.has(property)) continue;
              context.report({
                node: member,
                message:
                  `"${name}" repeats forever and animates "${property}", so the window styles and ` +
                  `paints every frame, even when it's scrolled out of sight. Animate opacity, ` +
                  `transform, translate, rotate or scale, and put them on an HTML element, not an <svg>.`,
              });
            }
          }
        }
      },
    };
  },
};
