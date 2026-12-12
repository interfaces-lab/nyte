import type { ToolMessage } from "../presentation.ts";

interface EditPatch {
  readonly path: string;
  /** Undefined until the client can read a call's diff; see the report's per-call diff decision. */
  readonly patch: string | undefined;
  readonly added: number;
  readonly removed: number;
  readonly created: boolean;
}

export function editPatch(message: ToolMessage): EditPatch | undefined {
  const { state } = message;

  if (state.phase !== "settled" || state.outcome.kind !== "ok") return undefined;
  const [edit] = state.edits;

  if (edit === undefined) return undefined;

  return {
    path: edit.path,
    patch: undefined,
    added: edit.added,
    removed: edit.removed,
    created: edit.status === "added",
  };
}
