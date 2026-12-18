import { defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

const FORMAT_WITHOUT_INTL =
  "Format it with plain string code, as replyAge in @nyte-ai/sdk/view does.";

const MISSING = new Map([
  ["Array.fromAsync", "Collect the items with a for await loop."],
  ["RegExp.escape", "Escape the text's special characters with String.prototype.replace."],
  ["Intl.Segmenter", "Split on code points with Array.from(text)."],
  ["Intl.ListFormat", "Join the items in code."],
  ["Intl.PluralRules", "Pick the form in code: count === 1 ? one : other."],
  ["Intl.RelativeTimeFormat", FORMAT_WITHOUT_INTL],
  ["Intl.DisplayNames", "Name the locale or region from a table of the ones shown."],
  ["Intl.DurationFormat", "Format it with formatWholeDuration in @nyte-ai/sdk/view."],
]);

const GLOBALS = new Set(["globalThis", "global", "window"]);

function propertyName(node: ESTree.MemberExpression): string | undefined {
  const { property } = node;

  if (!node.computed && property.type === "Identifier") return property.name;
  if (property.type === "Literal" && typeof property.value === "string") return property.value;

  return undefined;
}

function apiPath(node: ESTree.Node): string | undefined {
  if (node.type === "Identifier") return node.name;
  if (node.type !== "MemberExpression") return undefined;
  const object = apiPath(node.object);
  const property = propertyName(node);

  if (object === undefined || property === undefined) return undefined;

  return GLOBALS.has(object) ? property : `${object}.${property}`;
}

export const hermesApisRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Flag built-ins that the Hermes in the iOS app lacks and that apps/ios/src/runtime/polyfills.ts doesn't add.",
    },
    messages: {
      missing:
        "Hermes on iOS has no {{api}}, so this throws on the iPhone. {{fix}} Or add a polyfill to apps/ios/src/runtime/polyfills.ts and take {{api}} out of scripts/oxlint/ios/rules/hermes-apis.ts.",
    },
  },
  createOnce(context) {
    return {
      MemberExpression(node) {
        const api = apiPath(node);
        const fix = api === undefined ? undefined : MISSING.get(api);

        if (fix === undefined) return;
        const { parent } = node;

        if (parent.type === "UnaryExpression" && parent.operator === "typeof") return;
        context.report({ node, messageId: "missing", data: { api, fix } });
      },
    };
  },
});
