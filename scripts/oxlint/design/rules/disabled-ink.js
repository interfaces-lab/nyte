import { eachStyleBody, keyName, styleBody, styleText } from "../../shared/stylex-styles.js";
import { contentStair, namesDisabled, selectsDisabled } from "../../shared/ink.js";

const DISABLED_INK =
  "contentDisabled is for disabled controls. Use role.contentTertiary for information, " +
  "role.contentQuaternary for decoration.";

const disabledBranch = (context, node) => {
  const test = context.sourceCode.getText(node.test).trim();

  if (!namesDisabled(test)) return null;
  const negations = /^!*/.exec(test)[0].length;

  return negations % 2 === 0 ? node.consequent : node.alternate;
};

const strayDisabledInk = (context, node, allowed) => {
  if (node.type === "ObjectExpression") {
    return node.properties.flatMap((member) =>
      member.type === "Property"
        ? strayDisabledInk(context, member.value, allowed || selectsDisabled(context, member))
        : [],
    );
  }

  if (node.type === "ArrowFunctionExpression") {
    const body = styleBody(node);

    return body === undefined ? [] : strayDisabledInk(context, body, allowed);
  }

  if (node.type === "ConditionalExpression") {
    const selected = disabledBranch(context, node);

    return [node.consequent, node.alternate].flatMap((branch) =>
      strayDisabledInk(context, branch, allowed || branch === selected),
    );
  }

  if (allowed) return [];

  if (node.type === "TemplateLiteral") {
    const spliced = node.expressions.flatMap((part) => strayDisabledInk(context, part, false));

    return styleText(node).some((text) => text.includes("--nyte-content-disabled"))
      ? [node, ...spliced]
      : spliced;
  }

  return /^(?:role\.contentDisabled|--nyte-content-disabled)$/.test(contentStair(node) ?? "")
    ? [node]
    : [];
};

export default {
  meta: { docs: { description: "Keep role.contentDisabled to disabled states." } },
  create(context) {
    return eachStyleBody((style, entry) => {
      if (style === undefined) return;
      const name = keyName(entry.key, entry.computed);

      for (const node of strayDisabledInk(context, style, namesDisabled(name))) {
        context.report({
          node,
          message: `role.contentDisabled colours a style that is not a disabled state. ${DISABLED_INK}`,
        });
      }
    });
  },
};
