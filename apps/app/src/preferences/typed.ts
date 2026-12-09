import { Unsafe } from "typebox";
import type { Static, TSchema, TUnsafe } from "typebox";

type Proof<S extends TSchema, T> = [Static<S>] extends [T]
  ? [T] extends [Static<S>]
    ? S
    : never
  : never;

/** A schema checked to read exactly as `T`. */
export const typed =
  <T>() =>
  <S extends TSchema>(schema: Proof<S, T>): TUnsafe<T> =>
    Unsafe<T>(schema);
