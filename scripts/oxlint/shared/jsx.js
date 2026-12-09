export const readName = (node) => {
  if (node.type === "Identifier" || node.type === "JSXIdentifier") return node.name;

  if (node.type === "Literal") return node.value;

  return undefined;
};

export const attribute = (node, name) =>
  node.attributes.find((item) => item.type === "JSXAttribute" && readName(item.name) === name);

export const literal = (node) =>
  node?.type === "JSXExpressionContainer"
    ? literal(node.expression)
    : node?.type === "Literal"
      ? node.value
      : undefined;

export const rule = (description, create) => ({ meta: { docs: { description } }, create });

export const elementName = (node) =>
  node.type === "JSXMemberExpression"
    ? `${elementName(node.object)}.${elementName(node.property)}`
    : readName(node);
