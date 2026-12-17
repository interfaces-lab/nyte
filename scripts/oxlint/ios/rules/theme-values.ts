import { defineRule } from "@oxlint/plugins";

import type { ESTree } from "@oxlint/plugins";

const COLOR = /^(?:#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})|(?:rgba?|hsla?)\(.*\))$/i;

const FONT_SIZE = "fontSize";

function numeric(node: ESTree.Node | null | undefined): boolean {
  if (node?.type === "Literal") return typeof node.value === "number";
  return node?.type === "UnaryExpression" && numeric(node.argument);
}

function keyName(key: ESTree.Node): string | null {
  if (key.type === "Identifier") return key.name;
  if (key.type === "Literal" && typeof key.value === "string") return key.value;
  return null;
}

export const themeValuesRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Take colours and font sizes from the theme, never from a literal in a feature.",
    },
    messages: {
      color:
        '"{{value}}" is a literal colour, so dark mode and contrast settings never reach it. Use a colour from useTheme() or tokens in src/ui/theme.ts, adding one there if the design needs it.',
      fontSize:
        "A literal font size skips the type scale and Dynamic Type. Use a textStyles role, or typeScale.<role>.fontSize for a native prop, from src/ui/theme.ts.",
    },
  },
  createOnce(context) {
    return {
      Literal(node) {
        if (typeof node.value === "string" && COLOR.test(node.value.trim())) {
          context.report({ node, messageId: "color", data: { value: node.value } });
        }
      },
      Property(node) {
        if (keyName(node.key) === FONT_SIZE && numeric(node.value)) {
          context.report({ node, messageId: "fontSize" });
        }
      },
      JSXAttribute(node) {
        if (
          node.name.type === "JSXIdentifier" &&
          node.name.name === FONT_SIZE &&
          node.value?.type === "JSXExpressionContainer" &&
          numeric(node.value.expression)
        ) {
          context.report({ node, messageId: "fontSize" });
        }
      },
    };
  },
});
