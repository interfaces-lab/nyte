import { rule } from "../../shared/jsx.js";

const KIT_SOURCE = "/packages/ui/src/";

const SIZES = new Map([
  ["small", "sm"],
  ["medium", "md"],
  ["large", "lg"],
  ["sm", "sm"],
  ["md", "md"],
  ["lg", "lg"],
  ["xs", "xs"],
  ["xl", "xl"],
  ["tiny", "xs"],
  ["mini", "xs"],
  ["huge", "xl"],
  ["compact", "compact"],
  ["dense", "dense"],
]);

const TONES = new Set(["danger", "destructive", "critical", "warning", "success"]);

const LOOKS = new Set([
  "primary",
  "secondary",
  "tertiary",
  "ghost",
  "outline",
  "outlined",
  "plain",
  "solid",
  "filled",
  "flat",
  "subtle",
  "quiet",
  "raised",
  "elevated",
  "bordered",
  "borderless",
  "keycap",
  "keycaps",
  "minimal",
]);

const TYPE_WRAPPERS = new Set([
  "TSIntersectionType",
  "TSParenthesizedType",
  "TSTypeLiteral",
  "TSUnionType",
]);

const FUNCTIONS = new Set(["ArrowFunctionExpression", "FunctionDeclaration", "FunctionExpression"]);

const readKeyName = (node) =>
  node?.type === "Identifier" ? node.name : node?.type === "Literal" ? String(node.value) : "";

const classify = (word) => {
  if (SIZES.has(word)) return { kind: "size", axis: "size", value: SIZES.get(word) };
  if (TONES.has(word)) return { kind: "tone", axis: "tone", value: word };
  if (LOOKS.has(word)) return { kind: "look", axis: "variant", value: word };
  return undefined;
};

const functionName = (owner) => {
  if (owner.id) return readKeyName(owner.id);
  let holder = owner.parent;
  while (holder?.type === "CallExpression") holder = holder.parent;
  return holder?.type === "VariableDeclarator" ? readKeyName(holder.id) : "";
};

const propsOwner = (member) => {
  let holder = member.parent;
  while (holder && TYPE_WRAPPERS.has(holder.type)) holder = holder.parent;
  while (
    holder &&
    (holder.type === "TSTypeParameterInstantiation" || holder.type === "TSTypeReference")
  ) {
    holder = holder.parent;
    while (holder && TYPE_WRAPPERS.has(holder.type)) holder = holder.parent;
  }
  if (holder?.type === "TSInterfaceBody") holder = holder.parent;

  if (holder?.type === "TSInterfaceDeclaration" || holder?.type === "TSTypeAliasDeclaration") {
    const name = readKeyName(holder.id);
    return name.endsWith("Props") ? name.slice(0, -"Props".length) || name : undefined;
  }

  const parameter = holder?.type === "TSTypeAnnotation" ? holder.parent : undefined;
  const owner = parameter?.parent;
  if (!owner || !FUNCTIONS.has(owner.type) || owner.params?.[0] !== parameter) return undefined;
  const name = functionName(owner);
  return /^[A-Z]/.test(name) ? name : undefined;
};

export default rule(
  "Give a kit component's looks and sizes one prop, not a boolean each.",
  (context) => {
    if (!context.filename.replaceAll("\\", "/").includes(KIT_SOURCE)) return {};

    return {
      TSPropertySignature(node) {
        const type = node.typeAnnotation?.typeAnnotation;
        const members = type?.type === "TSUnionType" ? type.types : [type];
        if (
          !members.some((member) => member?.type === "TSBooleanKeyword") ||
          !members.every(
            (member) =>
              member?.type === "TSBooleanKeyword" || member?.type === "TSUndefinedKeyword",
          )
        ) {
          return;
        }
        const name = readKeyName(node.key);
        const found = classify(name.replace(/^(?:is|has)(?=[A-Z])/, "").toLowerCase());
        if (!found) return;
        const component = propsOwner(node);
        if (!component) return;
        context.report({
          node,
          message:
            `\`${name}\` is a ${found.kind}; make it a value of \`${found.axis}\` ("${found.value}") ` +
            `on ${component}, so two ${found.kind}s can't be on at once.`,
        });
      },
    };
  },
);
