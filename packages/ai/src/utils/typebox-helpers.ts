import { Type, Unsafe } from "typebox";
import type { Static, TProperties, TSchema, TUnsafe } from "typebox";

type Proof<S extends TSchema, T> = [Static<S>] extends [T]
  ? [T] extends [Static<S>]
    ? S
    : never
  : never;

/** Ties a schema to a hand-written type: it compiles only when the two describe the same values. */
export const typed =
  <T>() =>
  <S extends TSchema>(schema: Proof<S, T>): TUnsafe<T> =>
    Unsafe<T>(schema);

/** An object schema that rejects properties it doesn't name. */
export const object = <P extends TProperties>(properties: P) =>
  Type.Object(properties, { additionalProperties: false });

export function StringEnum<T extends string[]>(
  values: readonly [...T],
  options?: { description?: string; default?: T[number] },
) {
  return Type.Enum(values, { type: "string", ...options });
}
