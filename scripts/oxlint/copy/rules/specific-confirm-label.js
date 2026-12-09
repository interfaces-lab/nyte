import { elementName, literal, readName, rule } from "../../shared/jsx.js";
import { labels } from "../labels.js";

const vague = /^(OK|Ok|Confirm|Submit|Yes|No)$/;

export default rule("Name the action in confirmation labels.", (context) => ({
  JSXAttribute(node) {
    const label = literal(node.value);

    if (readName(node.name) !== "label" || typeof label !== "string" || !vague.test(label)) {
      return;
    }

    if (!["Button", "GlassButton"].includes(elementName(node.parent.name))) return;
    context.report({
      node,
      message:
        `"${label}" does not say what happens. Name the action and its target in Title ` +
        `Case, such as "Delete Thread" or "Discard Changes".`,
    });
  },
  JSXText(node) {
    if (!vague.test(node.value.trim())) return;

    if (node.parent?.type !== "JSXElement") return;

    if (!labels.has(elementName(node.parent.openingElement.name))) return;

    const children = node.parent.children.filter(
      (child) => child.type !== "JSXText" || child.value.trim(),
    );

    if (children.length !== 1) return;
    context.report({
      node,
      message:
        `"${node.value.trim()}" does not say what happens. Name the action and its target ` +
        `in Title Case, such as "Delete Thread" or "Discard Changes".`,
    });
  },
}));
