import { elementName, readName, rule } from "../../shared/jsx.js";

export default rule("Keep a popup open while the pointer is on it.", (context) => ({
  JSXAttribute(node) {
    const element = elementName(node.parent.name);

    if (readName(node.name) !== "onPointerEnter" || !/(?:Popup|Content)$/u.test(element)) return;
    context.report({
      node,
      message:
        `React calls onPointerEnter on <${element}> before the browser tells the trigger that ` +
        `the pointer left it, so the trigger's close timer starts last and the popup closes under ` +
        `the pointer. Open it from its Base UI trigger, which handles this, or use onPointerOver.`,
    });
  },
}));
