import { elementName, rule } from "../../shared/jsx.js";
import { labels } from "../labels.js";

const smallWords = new Set([
  "a",
  "an",
  "and",
  "as",
  "at",
  "but",
  "by",
  "for",
  "from",
  "in",
  "of",
  "on",
  "or",
  "the",
  "to",
  "via",
  "vs",
  "with",
]);

const lowercaseWord = /^[a-z][a-z'’-]*$/;

export default rule("Use Title Case for visible control labels.", (context) => ({
  JSXElement(node) {
    if (!labels.has(elementName(node.openingElement.name))) return;

    const children = node.children.filter(
      (child) => child.type !== "JSXText" || child.value.trim(),
    );

    if (children.length !== 1 || children[0].type !== "JSXText") return;
    const text = children[0].value.trim();

    if (["Aa", "ab"].includes(text)) return;

    if (!/^[A-Za-z][A-Za-z '’-]{1,40}$/.test(text)) return;

    if (
      text
        .split(/\s+/)
        .every((word, index) => (index > 0 && smallWords.has(word)) || !lowercaseWord.test(word))
    ) {
      return;
    }

    const titled = text
      .split(" ")
      .map((word, index) =>
        (index > 0 && smallWords.has(word)) || !lowercaseWord.test(word)
          ? word
          : word.charAt(0).toUpperCase() + word.slice(1),
      )
      .join(" ");

    context.report({
      node: children[0],
      message:
        `"${text}" on <${elementName(node.openingElement.name)}> is not Title Case. Write ` +
        `"${titled}": button and menu labels capitalize every word except short ones such ` +
        `as a, of, and to after the first.`,
    });
  },
}));
