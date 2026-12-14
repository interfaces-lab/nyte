import { readFileSync, writeFileSync } from "node:fs";

const ROOTS = ["chats.Change", "chats.ListChange", "chats.WorkChange"];

const root = JSON.parse(
  readFileSync(new URL("../../../server/schema.json", import.meta.url), "utf8"),
);
const defs = root.$defs ?? {};
const target = new URL("../src/store/feed-schemas.gen.ts", import.meta.url);

function typeName(raw) {
  return raw
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join("");
}

function schemaName(raw) {
  return `${typeName(raw)}Schema`;
}

function refName(schema) {
  return schema.$ref.replace(/^#\/\$defs\//, "");
}

function emit(schema, indent) {
  if (typeof schema.$ref === "string") return schemaName(refName(schema));

  if (Array.isArray(schema.enum)) {
    return `Type.Union([${schema.enum.map((value) => `Type.Literal(${JSON.stringify(value)})`).join(", ")}])`;
  }

  switch (schema.type) {
    case "string":
      return "Type.String()";
    case "integer":
    case "number":
      return "Type.Number()";
    case "boolean":
      return "Type.Boolean()";
    case "array":
      return `Type.Array(${emit(schema.items, indent)})`;
    case "object": {
      const properties = Object.entries(schema.properties ?? {});

      if (properties.length === 0) return "Type.Record(Type.String(), Type.Unknown())";
      const required = new Set(schema.required ?? []);
      const inner = `${indent}  `;
      const lines = properties.map(([key, value]) => {
        const type = emit(value, inner);

        return `${inner}${key}: ${required.has(key) ? type : `Type.Optional(${type})`},`;
      });

      return `Type.Object({\n${lines.join("\n")}\n${indent}})`;
    }
    default:
      throw new Error(`feed-schemas: no TypeBox form for ${JSON.stringify(schema)}`);
  }
}

const order = [];
const seen = new Set();

function visit(name) {
  if (seen.has(name)) return;
  seen.add(name);
  const schema = defs[name];

  if (schema === undefined) throw new Error(`feed-schemas: ${name} is not in server/schema.json`);
  for (const ref of JSON.stringify(schema).matchAll(/"\$ref":"#\/\$defs\/([^"]+)"/g)) visit(ref[1]);
  order.push(name);
}

for (const name of ROOTS) visit(name);

const body = order
  .map((name) => {
    const exported = ROOTS.includes(name) ? "export " : "";

    return `${exported}const ${schemaName(name)} = ${emit(defs[name], "")};`;
  })
  .join("\n\n");

writeFileSync(
  target,
  `// Generated from server/schema.json by scripts/feed-schemas.mjs. Run \`pnpm --dir apps/ios feed-schemas\`.

import { Type } from "typebox";

export const feedSchemaHash = ${JSON.stringify(root.hash)};

${body}
`,
);
