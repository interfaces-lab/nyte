import { Type } from "typebox";
import { Value } from "typebox/value";
import { UNREVEALED } from "./bench-view.ts";
import { defineTabKind } from "./kinds.ts";
import { EDITOR_SLOT } from "./model.ts";

const ScopeState = Type.Object({
  scope: Type.Union([
    Type.Object({ kind: Type.Enum(["uncommitted", "staged", "unstaged", "thread"]) }),
    Type.Object({ kind: Type.Literal("turn"), turn_id: Type.String({ minLength: 1 }) }),
    Type.Object({ kind: Type.Literal("branch"), base: Type.String({ minLength: 1 }) }),
    Type.Object({
      kind: Type.Literal("commit"),
      oid: Type.String({ minLength: 1 }),
      base: Type.String({ minLength: 1 }),
    }),
  ]),
});

const FileState = Type.Object({
  path: Type.String({ pattern: "^/" }),
  preview: Type.Optional(Type.Boolean()),
});

export const CHANGES = defineTabKind({
  kind: "changes",
  label: "Changes",
  icon: "git-branch",
  read({ id, state }) {
    if (!Value.Check(ScopeState, state)) return undefined;
    const { scope } = state;

    return {
      id,
      kind: "changes",
      scope: scope.kind === "turn" ? { kind: "turn", turnId: scope.turn_id } : scope,
      ...UNREVEALED,
    };
  },
  write: ({ scope }) => ({
    state: { scope: scope.kind === "turn" ? { kind: "turn", turn_id: scope.turnId } : scope },
  }),
});

export const EDITOR = defineTabKind({
  kind: "editor",
  label: "Editor",
  icon: "file-text",
  read: ({ id }) => ({ id, kind: "editor" }),
  write: () => ({ slot: EDITOR_SLOT }),
});

defineTabKind({
  kind: "file",
  label: "File",
  icon: "file",
  read: ({ id, state }) =>
    Value.Check(FileState, state)
      ? { id, kind: "file", path: state.path, preview: state.preview === true }
      : undefined,
  write: ({ path, preview }) => ({
    slot: EDITOR_SLOT,
    state: preview ? { path, preview } : { path },
  }),
  name: ({ path }) => path.split(/[\\/]/u).at(-1) ?? path,
});
