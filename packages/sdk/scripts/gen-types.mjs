import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const schemaPath = resolve(import.meta.dirname, "../../../server/schema.json");
const root = JSON.parse(readFileSync(schemaPath, "utf8"));

const ledger = JSON.parse(
  readFileSync(resolve(import.meta.dirname, "../../../server/api/revision.json"), "utf8"),
);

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

function emitType(schema, indent = "", at = "") {
  if (!schema || typeof schema !== "object") return "unknown";

  if (typeof schema.$ref === "string") {
    const refName = schema.$ref.replace(/^#\/\$defs\//, "");
    return toTypeName(refName);
  }

  if (Array.isArray(schema.oneOf) && schema.type === undefined) {
    return schema.oneOf.map((member) => emitType(member, indent, at)).join(" | ");
  }

  if (Array.isArray(schema.enum)) {
    return schema.enum.map((value) => JSON.stringify(value)).join(" | ");
  }

  if (Array.isArray(schema.type)) {
    return schema.type.map((t) => emitType({ ...schema, type: t }, indent, at)).join(" | ");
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
      const item = emitType(schema.items, indent, at);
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
        const path = at === "" ? key : [at, key].join(".");
        const always = req.has(key) && (at === "" || !(ledger.since[path] > ledger.oldest_server));
        lines.push(
          `${inner}${propKey(key)}${always ? "" : "?"}: ${emitType(props[key], inner, path)};`,
        );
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
    out.push(`export interface ${typeName} ${emitType(schema, "", name)}`);
  } else {
    out.push(`export type ${typeName} = ${emitType(schema, "", name)};`);
  }
}

function paramsSince(name, method) {
  const params = method.properties.params;
  const at = params.$ref === undefined ? `${name}.params` : params.$ref.replace(/^#\/\$defs\//, "");
  const shape = params.$ref === undefined ? params : defs[at];
  const since = Object.keys(shape.properties ?? {}).flatMap((key) => {
    const revision = ledger.since[`${at}.${key}`];

    return revision === undefined ? [] : [[key, revision]];
  });

  return since.length === 0 ? undefined : Object.fromEntries(since);
}

const facts = {};
for (const [name, method] of Object.entries(root.properties ?? {})) {
  const params = paramsSince(name, method);

  facts[name] = {
    ...(ledger.since[name] === undefined ? {} : { since: ledger.since[name] }),
    ...(params === undefined ? {} : { params }),
    ...(method.repeatable === true ? { repeatable: true } : {}),
    ...(method.ordered === true ? { ordered: true } : {}),
    ...(method.local === true ? { local: true } : {}),
    ...(method.properties?.events === undefined ? {} : { stream: true }),
  };
}

out.push(
  "",
  `export interface Methods ${emitType(root, "")}`,
  "",
  `export interface Services ${emitType(root.services, "")}`,
  "",
  `export type Frame = ${emitType(root.frames, "")};`,
  "",
  "export interface MethodFacts {",
  "  readonly since?: number;",
  "  readonly params?: { readonly [field: string]: number };",
  "  readonly repeatable?: true;",
  "  readonly ordered?: true;",
  "  readonly local?: true;",
  "  readonly stream?: true;",
  "}",
  "",
  `export const methods: { readonly [M in keyof Methods]: MethodFacts } = ${JSON.stringify(facts, null, 2)};`,
  "",
  `export const errorCodes = ${JSON.stringify((root.errors ?? []).map((error) => error.code))} as const;`,
  "",
  `export const api = ${JSON.stringify({ revision: ledger.revision, oldestServer: ledger.oldest_server })} as const;`,
  "",
);

process.stdout.write(out.join("\n"));
