import { Type } from "typebox";
import type { TCyclic, TProperties, TSchema } from "typebox";
import { Guard } from "typebox/guard";
import { standard } from "./schema.ts";
import type { Decoded, Schema } from "./schema.ts";

export type Json =
  | null
  | boolean
  | number
  | string
  | readonly Json[]
  | { readonly [key: string]: Json };

const JSON_DEFINITION = Type.Union([
  Type.Null(),
  Type.Boolean(),
  Type.Number(),
  Type.String(),
  Type.Array(Type.Ref("Json")),
  Type.Record(Type.String(), Type.Ref("Json")),
]);

export const JsonType = Type.Unsafe<Json>(Type.Ref("Json"));

export const JsonObjectType = Type.Record(Type.String(), JsonType);

export type JsonSchema = Decoded<typeof JsonObjectType>;

export function cyclicWithJson<Definitions extends TProperties, Ref extends string>(
  definitions: Definitions,
  ref: Ref,
): TCyclic<{ Json: typeof JSON_DEFINITION } & Definitions, Ref> {
  return Type.Cyclic({ Json: JSON_DEFINITION, ...definitions }, ref);
}

export function withJson<T extends TSchema>(
  schema: T,
): TCyclic<{ Json: typeof JSON_DEFINITION } & { Root: T }, "Root"> {
  return cyclicWithJson({ Root: schema }, "Root");
}

export const JsonValueSchema: Schema<Json> = standard(withJson(JsonType));

export const JsonObjectSchema: Schema<JsonSchema> = standard(withJson(JsonObjectType));

// oxlint-disable-next-line nyte-code/no-is-helper-names -- the public guard every package narrows untyped input with
export function isJson(value: unknown): value is Json {
  if (value === null) return true;

  switch (typeof value) {
    case "string":
    case "boolean":
      return true;
    case "number":
      return Number.isFinite(value);
    case "object":
      break;
    default:
      return false;
  }

  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      if (!isJson(value[index])) return false;
    }

    return true;
  }

  if (!Guard.IsObjectNotArray(value)) return false;

  for (const key in value) {
    if (Object.hasOwn(value, key) && !isJson(value[key])) return false;
  }

  return true;
}

// oxlint-disable-next-line nyte-code/no-is-helper-names -- the public guard every package narrows a JSON value to an object with
export function isJsonObject(value: Json | undefined): value is JsonSchema {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
