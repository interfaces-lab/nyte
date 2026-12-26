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

const EM_DASH =
  'uses an em dash. Split it into two sentences, or use a comma, colon or parentheses. A lone "—" for an empty value is fine.';

const EXCLAMATION =
  "uses an exclamation mark. End it with a full stop and say it plainly. Interface copy informs, it doesn't cheer.";

export default rule("Keep em dashes and exclamation marks out of interface copy.", (context) => {
  const check = (node, text) => {
    const shown = text.trim().replaceAll(/\s+/g, " ");
    const found =
      shown.includes("—") && text !== "—" ? EM_DASH : SHOUT.test(shown) ? EXCLAMATION : null;

    if (found === null) return;
    const quoted = shown.length > 48 ? `${shown.slice(0, 47)}…` : shown;

    context.report({ node, message: `"${quoted}" ${found}` });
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
      else if (value?.type === "TemplateLiteral") {
        for (const quasi of value.quasis) check(quasi, quasi.value.cooked ?? "");
      }
    },
  };
});
