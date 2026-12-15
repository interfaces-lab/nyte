import { keyName, styleText } from "./stylex-styles.js";

export const contentStair = (node) => {
  if (
    node.type === "MemberExpression" &&
    !node.computed &&
    node.object.type === "Identifier" &&
    node.object.name === "role" &&
    node.property.type === "Identifier" &&
    /^content[A-Z]/.test(node.property.name)
  ) {
    return `role.${node.property.name}`;
  }

  return /--nyte-content-[\w-]+/.exec(styleText(node).join(""))?.[0] ?? null;
};

export const namesDisabled = (text) => /disabled/i.test(text ?? "");

const DISABLED_SELECTOR =
  /:disabled(?![-\w])|\[(?:data-)?disabled\]|\[aria-disabled(?:=(["']?)true\1)?\]/;

const withoutNegations = (text) => {
  const open = text.indexOf(":not(");

  if (open < 0) return text;
  let depth = 0;
  let close = open + 4;

  for (; close < text.length; close++) {
    if (text[close] === "(") depth += 1;

    if (text[close] === ")") depth -= 1;

    if (depth === 0) break;
  }

  return withoutNegations(text.slice(0, open) + text.slice(close + 1));
};

const selectorText = (node) =>
  node.type === "CallExpression" ? node.arguments.flatMap(styleText) : styleText(node);

const constantText = (context, name) =>
  context.sourceCode.ast.body
    .flatMap((statement) =>
      statement.type === "ExportNamedDeclaration" ? [statement.declaration] : [statement],
    )
    .filter((statement) => statement?.type === "VariableDeclaration")
    .flatMap((declaration) => declaration.declarations)
    .filter((declarator) => declarator.id.type === "Identifier" && declarator.id.name === name)
    .flatMap((declarator) => (declarator.init ? selectorText(declarator.init) : []))
    .join("");

const keyText = (context, member) => {
  if (!member.computed) return keyName(member.key, false) ?? "";

  if (member.key.type === "Identifier") return constantText(context, member.key.name);

  return context.sourceCode.getText(member.key);
};

export const selectsDisabled = (context, member) =>
  DISABLED_SELECTOR.test(withoutNegations(keyText(context, member)));
