import { attribute, literal, readName, rule } from "../../shared/jsx.js";

const onlyStops = (value) => {
  const handler = value?.type === "JSXExpressionContainer" ? value.expression : undefined;
  const body = handler?.type === "ArrowFunctionExpression" ? handler.body : undefined;
  const call =
    body?.type === "BlockStatement" && body.body.length === 1 ? body.body[0].expression : body;

  return (
    call?.type === "CallExpression" &&
    call.callee.type === "MemberExpression" &&
    readName(call.callee.property) === "stopPropagation"
  );
};

const nonControls = new Set(["div", "span", "li", "img", "section", "p"]);

export default rule("Use a control for a clickable target.", (context) => ({
  JSXOpeningElement(node) {
    const onClick = attribute(node, "onClick");

    if (!nonControls.has(readName(node.name)) || !onClick || onlyStops(onClick.value)) return;

    if (["option", "treeitem"].includes(literal(attribute(node, "role")?.value))) return;
    const element = readName(node.name);
    context.report({
      node,
      message:
        `<${element} onClick> is not a control, so keyboard and screen-reader users cannot ` +
        `reach it. Use Button from @nyte-ai/ui/button for an action, Row.Primary from ` +
        `@nyte-ai/ui/row for a list row, or <a href> for navigation. Keep a clickable ` +
        `<${element}> only as role="option" or role="treeitem" inside a listbox or tree.`,
    });
  },
}));
