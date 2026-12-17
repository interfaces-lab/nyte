import { stringLiteral } from "../../shared/stylex-styles.js";
import { readName, rule } from "../../shared/jsx.js";

const COPY_ATTRIBUTES = new Set([
  "aria-label",
  "aria-description",
  "alt",
  "placeholder",
  "title",
  "label",
  "description",
  "caption",
  "hint",
  "message",
  "meta",
  "detail",
  "disabledReason",
]);

const SHOUT = /[\p{L}\p{N})]!(?=$|[\s"'’”)\]])/u;

const problem = (text) => {
  const trimmed = text.trim();

  if (trimmed.includes("—") && trimmed !== "—") {
    return 'uses an em dash. Split it into two sentences, or use a comma, colon or parentheses. A lone "—" for an empty value is fine.';
  }

  if (SHOUT.test(trimmed)) {
    return "uses an exclamation mark. Say it plainly: interface copy states, it doesn't cheer.";
  }

  return null;
};

const quote = (text) => {
  const trimmed = text.trim().replaceAll(/\s+/g, " ");

  return trimmed.length > 48 ? `${trimmed.slice(0, 47)}…` : trimmed;
};

export default rule("Keep em dashes and exclamation marks out of interface copy.", (context) => {
  const check = (node, text) => {
    const found = problem(text);

    if (found !== null) context.report({ node, message: `"${quote(text)}" ${found}` });
  };

  return {
    JSXText(node) {
      check(node, node.value);
    },
    JSXAttribute(node) {
      const name = readName(node.name);

      if (typeof name !== "string" || !COPY_ATTRIBUTES.has(name)) return;
      const value =
        node.value?.type === "JSXExpressionContainer" ? node.value.expression : node.value;

      if (stringLiteral(value)) check(value, value.value);
    },
  };
});
