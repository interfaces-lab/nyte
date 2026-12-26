import { Type } from "typebox";

/** Checks a `ShellKeptText` that comes from a window or from the disk. */
export const KeptTextSchema = Type.Object({
  folder: Type.String(),
  path: Type.String(),
  id: Type.Optional(Type.String()),
  base: Type.Optional(Type.String()),
  disk: Type.Optional(Type.String()),
  held: Type.Optional(Type.String()),
  server: Type.Optional(Type.String()),
  kept: Type.Optional(Type.String()),
  store: Type.Optional(Type.String()),
  text: Type.String(),
});
