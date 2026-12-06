import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const schemaPath = resolve(import.meta.dirname, "../../../server/schema.json");
const root = JSON.parse(readFileSync(schemaPath, "utf8"));

const defs = root.$defs ?? {};

function toTypeName(raw) {
  return raw
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join("");
}

function propKey(key) {
  return /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(key) ? key : JSON.stringify(key);
}

function emitType(schema, indent = "") {
  if (!schema || typeof schema !== "object") return "unknown";

  if (typeof schema.$ref === "string") {
    const refName = schema.$ref.replace(/^#\/\$defs\//, "");
    return toTypeName(refName);
  }

  if (Array.isArray(schema.enum)) {
    return schema.enum.map((value) => JSON.stringify(value)).join(" | ");
  }

  if (Array.isArray(schema.type)) {
    return schema.type.map((t) => emitType({ ...schema, type: t }, indent)).join(" | ");
  }

  switch (schema.type) {
    case "string":
      return "string";
    case "integer":
    case "number":
      return "number";
    case "boolean":
      return "boolean";
    case "null":
      return "null";
    case "array": {
      const item = emitType(schema.items, indent);
      const wrapped = item.includes(" | ") ? `(${item})` : item;
      return `${wrapped}[]`;
    }
    case "object": {
      const props = schema.properties ?? {};
      const keys = Object.keys(props);
      const req = new Set(schema.required ?? []);
      const allowExtra =
        schema.additionalProperties === true ||
        (typeof schema.additionalProperties === "object" &&
          schema.additionalProperties !== null &&
          schema.additionalProperties.not === undefined);

      if (keys.length === 0) {
        if (allowExtra) {
          const val =
            typeof schema.additionalProperties === "object" &&
            Object.keys(schema.additionalProperties).length > 0
              ? emitType(schema.additionalProperties, indent)
              : "unknown";
          return `{ [k: string]: ${val} }`;
        }
        return "{}";
      }

      const inner = `${indent}  `;
      const lines = ["{"];
      for (const key of keys) {
        const opt = req.has(key) ? "" : "?";
        lines.push(`${inner}${propKey(key)}${opt}: ${emitType(props[key], inner)};`);
      }
      if (
        allowExtra &&
        typeof schema.additionalProperties === "object" &&
        Object.keys(schema.additionalProperties).length > 0
      ) {
        lines.push(`${inner}[k: string]: ${emitType(schema.additionalProperties, inner)};`);
      }
      lines.push(`${indent}}`);
      return lines.join("\n");
    }
    default:
      return "unknown";
  }
}

const out = ["// Generated from server/schema.json. Run `pnpm --dir packages/sdk generate`.", ""];

const defNames = Object.keys(defs).sort();
for (const name of defNames) {
  const schema = defs[name];
  const typeName = toTypeName(name);
  if (schema.type === "object" && schema.properties && Object.keys(schema.properties).length > 0) {
    out.push(`export interface ${typeName} ${emitType(schema, "")}`);
  } else {
    out.push(`export type ${typeName} = ${emitType(schema, "")};`);
  }
}

out.push("");
out.push(`export interface Methods ${emitType(root, "")}`);
out.push("");

process.stdout.write(out.join("\n"));
