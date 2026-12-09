import { stringLiteral } from "../../shared/stylex-styles.js";
import { elementName, readName, rule } from "../../shared/jsx.js";
import { captioned } from "../labels.js";

const disabledFlag = (node) =>
  node.type === "UnaryExpression"
    ? disabledFlag(node.argument)
    : /(?:^d|D)isabled$/.test(
        String(readName(node.type === "MemberExpression" ? node.property : node)),
      );

const visibleText = (node) =>
  (stringLiteral(node) && node.value.trim() !== "") ||
  node.type === "TemplateLiteral" ||
  ((node.type === "JSXElement" || node.type === "JSXFragment") &&
    !node.openingElement?.attributes.some(
      (item) =>
        item.type === "JSXSpreadAttribute" &&
        item.argument.arguments?.some((argument) => readName(argument) === "srOnly"),
    ) &&
    node.children.some((child) => child.type === "JSXText" && child.value.trim()));

export default rule("Keep disabled controls to their label and shortcut.", (context) => ({
  JSXExpressionContainer(node) {
    const { expression, parent } = node;

    if (
      parent?.type === "JSXAttribute" &&
      !["meta", "description"].includes(readName(parent.name))
    ) {
      return;
    }

    const [test, branches] =
      expression.type === "ConditionalExpression"
        ? [expression.test, [expression.consequent, expression.alternate]]
        : expression.type === "LogicalExpression" && expression.operator === "&&"
          ? [expression.left, [expression.right]]
          : [undefined, []];

    const owner = parent?.type === "JSXAttribute" ? parent.parent : parent?.openingElement;

    if (!owner || !captioned.has(elementName(owner.name))) return;

    if (!branches.some(visibleText) || !disabledFlag(test)) return;
    context.report({
      node,
      message:
        `This caption shows only while "${context.sourceCode.getText(test)}" holds, but a ` +
        `disabled control shows its label and shortcut only. Drop the caption, and pass ` +
        `disabledReason to Button only when the reason it is disabled is not obvious.`,
    });
  },
}));
