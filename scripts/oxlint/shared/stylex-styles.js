export const stringLiteral = (node) => node?.type === "Literal" && typeof node.value === "string";

export const numberLiteral = (node) => node?.type === "Literal" && Number.isFinite(node.value);

export const styleText = (node) => {
  if (stringLiteral(node)) return [node.value];

  if (node.type === "TemplateLiteral") return node.quasis.map((quasi) => quasi.value.cooked ?? "");

  return [];
};

export const memberHandle = (node) =>
  node?.type === "MemberExpression" &&
  !node.computed &&
  node.object.type === "Identifier" &&
  node.property.type === "Identifier"
    ? { group: node.object.name, key: node.property.name }
    : null;

export const valueParts = (node) => {
  switch (node.type) {
    case "TemplateLiteral":
      return [node, ...node.expressions.flatMap(valueParts)];
    case "ConditionalExpression":
      return [...valueParts(node.consequent), ...valueParts(node.alternate)];
    case "LogicalExpression":
    case "BinaryExpression":
      return [...valueParts(node.left), ...valueParts(node.right)];
    default:
      return [node];
  }
};

export const namesProperty = (key) =>
  key !== "default" && !key.startsWith(":") && !key.startsWith("@") && !key.startsWith("[");

const createBindings = () => {
  const namespaces = new Set();
  const creators = new Set();

  return {
    collect(node) {
      if (node.source.value !== "@stylexjs/stylex") return;

      for (const specifier of node.specifiers) {
        if (
          specifier.type === "ImportNamespaceSpecifier" ||
          specifier.type === "ImportDefaultSpecifier"
        ) {
          namespaces.add(specifier.local.name);
        } else if (specifier.imported?.name === "create") {
          creators.add(specifier.local.name);
        }
      }
    },
    isCreateCall(node) {
      if (node.callee.type === "Identifier") return creators.has(node.callee.name);

      return (
        node.callee.type === "MemberExpression" &&
        !node.callee.computed &&
        node.callee.property.type === "Identifier" &&
        node.callee.property.name === "create" &&
        node.callee.object.type === "Identifier" &&
        namespaces.has(node.callee.object.name)
      );
    },
  };
};

export const keyName = (key, computed) => {
  if (computed) return null;

  if (key.type === "Identifier") return key.name;

  if (stringLiteral(key)) return key.value;

  return null;
};

export const styleBody = (node) => {
  if (node.type !== "ArrowFunctionExpression") return node;

  if (node.body.type !== "BlockStatement") return node.body;

  return node.body.body.find((statement) => statement.type === "ReturnStatement")?.argument;
};

export const eachStyleBody = (visit) => {
  const bindings = createBindings();

  return {
    ImportDeclaration(node) {
      bindings.collect(node);
    },
    CallExpression(node) {
      if (!bindings.isCreateCall(node) || node.arguments[0]?.type !== "ObjectExpression") return;

      for (const style of node.arguments[0].properties) {
        if (style.type === "Property") visit(styleBody(style.value), style);
      }
    },
  };
};

export const HOVER_QUERY = "@media (hover: hover) and (pointer: fine)";

export const guardsHover = (member) => {
  if (!member.computed) return keyName(member.key, false) === HOVER_QUERY;

  return (
    member.key.type === "MemberExpression" &&
    !member.key.computed &&
    member.key.object.type === "Identifier" &&
    member.key.object.name === "media" &&
    member.key.property.type === "Identifier" &&
    member.key.property.name === "hover"
  );
};

export const eachStyleMember = (node, visit, guarded = false) => {
  if (node?.type !== "ObjectExpression") return;

  for (const member of node.properties) {
    if (member.type !== "Property") continue;
    visit(member, node, guarded, keyName(member.key, member.computed));
    eachStyleMember(styleBody(member.value), visit, guarded || guardsHover(member));
  }
};
