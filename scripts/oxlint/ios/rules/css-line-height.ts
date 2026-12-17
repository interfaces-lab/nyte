import { defineRule } from "@oxlint/plugins";

import type { ESTree } from "@oxlint/plugins";

function createsCss(node: ESTree.CallExpression): boolean {
  const callee = node.callee;

  return (
    callee.type === "MemberExpression" &&
    callee.object.type === "Identifier" &&
    callee.object.name === "css" &&
    callee.property.type === "Identifier" &&
    callee.property.name === "create"
  );
}

function numeric(node: ESTree.Node): boolean {
  if (node.type === "Literal") return typeof node.value === "number";
  return node.type === "UnaryExpression" && numeric(node.argument);
}

function readsTypeScale(node: ESTree.Node): boolean {
  if (node.type === "Identifier") return node.name === "typeScale";
  return node.type === "MemberExpression" && readsTypeScale(node.object);
}

function keyName(key: ESTree.Node): string | null {
  if (key.type === "Identifier") return key.name;
  if (key.type === "Literal" && typeof key.value === "string") return key.value;
  return null;
}

export const cssLineHeightRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Write a fixed line height in css.create as a pixel string, not a number.",
    },
    messages: {
      ratio:
        'In css.create a numeric lineHeight is a CSS ratio of the font size, not pixels. Write a fixed line height as a string such as "24px", or use a textStyles role from src/ui/theme.ts.',
    },
  },
  createOnce(context) {
    const visit = (node: ESTree.Node) => {
      if (node.type !== "ObjectExpression") return;

      for (const property of node.properties) {
        if (property.type !== "Property") continue;

        if (
          keyName(property.key) === "lineHeight" &&
          (numeric(property.value) || readsTypeScale(property.value))
        ) {
          context.report({ node: property, messageId: "ratio" });
        }
        visit(property.value);
      }
    };

    return {
      CallExpression(node) {
        if (!createsCss(node)) return;

        for (const argument of node.arguments) visit(argument);
      },
    };
  },
});
