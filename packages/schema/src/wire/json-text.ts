import { Type } from "typebox";
import { compile } from "../schema.ts";
import { SdkError } from "../errors.ts";
import { isJsonObject } from "../json.ts";
import type { Json } from "../json.ts";

export const unchecked = compile(Type.Unsafe<Json>({}));

export function parseJson(text: string): Json {
  const value = readJson(text);

  if (value === undefined) throw new SdkError("invalid", "The body is not JSON.");

  return value;
}

export function readJson(text: string): Json | undefined {
  try {
    const value: unknown = JSON.parse(text);

    return unchecked.Check(value) && !holdsInfinity(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

function holdsInfinity(value: Json): boolean {
  if (typeof value === "number") return !Number.isFinite(value);

  if (typeof value !== "object" || value === null) return false;

  if (isJsonObject(value)) {
    for (const key in value) {
      if (holdsInfinity(value[key] ?? null)) return true;
    }

    return false;
  }

  for (let index = 0; index < value.length; index += 1) {
    if (holdsInfinity(value[index] ?? null)) return true;
  }

  return false;
}
