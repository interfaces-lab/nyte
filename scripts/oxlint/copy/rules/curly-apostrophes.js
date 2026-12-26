import { readName, rule } from "../../shared/jsx.js";

const COPY_NAMES = new Set([
  "aria-label",
  "aria-description",
  "placeholder",
  "title",
  "label",
  "description",
  "message",
  "detail",
  "disabledReason",
  "text",
  "note",
]);

const STRAIGHT = /\p{L}'\p{L}/u;

export default rule("Keep apostrophes in interface copy curly.", (context) => {
  const check = (node, text) => {
    const shown = text.trim().replaceAll(/\s+/g, " ");

    if (!STRAIGHT.test(shown)) return;
    const quoted = shown.length > 48 ? `${shown.slice(0, 47)}…` : shown;

    context.report({
      node,
      message: `"${quoted}" has a straight apostrophe. Write it as ’, as the rest of the window's copy does.`,
    });
  };

  const checkValue = (value) => {
    if (value?.type === "Literal" && typeof value.value === "string") check(value, value.value);
    else if (value?.type === "TemplateLiteral") {
      for (const quasi of value.quasis) check(quasi, quasi.value.cooked ?? "");
    } else if (value?.type === "ConditionalExpression") {
      checkValue(value.consequent);
      checkValue(value.alternate);
    }
  };

  return {
    JSXText(node) {
      check(node, node.value);
    },
    JSXAttribute(node) {
      const name = readName(node.name);

      if (typeof name !== "string" || !COPY_NAMES.has(name)) return;
      checkValue(
        node.value?.type === "JSXExpressionContainer" ? node.value.expression : node.value,
      );
    },
    Property(node) {
      if (node.key.type === "Identifier" && COPY_NAMES.has(node.key.name)) checkValue(node.value);
    },
  };
});
