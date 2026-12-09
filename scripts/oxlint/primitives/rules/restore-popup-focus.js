import { elementName, literal, readName, rule } from "../../shared/jsx.js";

export default rule("Return focus after closing a popup.", (context) => ({
  JSXAttribute(node) {
    if (readName(node.name) !== "finalFocus" || literal(node.value) !== false) return;
    context.report({
      node,
      message:
        `finalFocus={false} on <${elementName(node.parent.name)}> drops focus to the page when ` +
        `the popup closes, so a keyboard user loses their place. Omit finalFocus to return ` +
        `focus to the trigger, or pass a ref to the element that should take it.`,
    });
  },
}));
