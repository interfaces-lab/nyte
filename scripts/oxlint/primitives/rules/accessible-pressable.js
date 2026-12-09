import { attribute, literal, readName, rule } from "../../shared/jsx.js";

export default rule("Give native Pressable controls an accessible role or label.", (context) => ({
  JSXOpeningElement(node) {
    if (
      readName(node.name) !== "Pressable" ||
      literal(attribute(node, "accessible")?.value) === false ||
      node.attributes.some(
        (item) =>
          item.type === "JSXSpreadAttribute" ||
          ["accessibilityRole", "accessibilityLabel", "role", "aria-label"].includes(
            readName(item.name),
          ),
      )
    ) {
      return;
    }
    context.report({
      node,
      message:
        "<Pressable> has neither accessibilityRole nor accessibilityLabel, so VoiceOver and " +
        'TalkBack announce it with no name or purpose. Add accessibilityRole="button" for ' +
        'an action or "link" for navigation, and accessibilityLabel when it has no visible ' +
        "text.",
    });
  },
}));
