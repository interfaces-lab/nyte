import { defineRule } from "@oxlint/plugins";

import type { ESTree } from "@oxlint/plugins";

const SNAKE_CASE = /^[a-z][a-z\d]*(?:_[a-z\d]+)+$/u;

function keyName(key: ESTree.PropertyKey): string | null {
  if (key.type === "Identifier") return key.name;

  return key.type === "Literal" && typeof key.value === "string" ? key.value : null;
}

export const noSnakeCaseFieldsRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow snake_case fields in type declarations, where they mean a server shape declared by hand.",
    },
    messages: {
      wireField:
        '"{{name}}" is spelled like a server field. Import the type from @nyte-ai/sdk/server instead of declaring its shape here. If the field is the app\'s own, give it a camelCase name.',
    },
  },
  createOnce(context) {
    return {
      TSPropertySignature(node) {
        const name = node.computed ? null : keyName(node.key);

        if (name === null || !SNAKE_CASE.test(name)) return;
        context.report({ node: node.key, messageId: "wireField", data: { name } });
      },
    };
  },
});
