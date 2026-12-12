import type { ChatsEditView } from "@nyte-ai/sdk/server";
import type { GitComparison } from "@nyte-ai/sdk/view";

/**
 * Which agent edits Changed Files reads: every run of the chat, one turn's run between its two
 * snapshots, or one edit between the two blobs it kept.
 */
export type ChangesScope =
  | { readonly kind: "chat" }
  | { readonly kind: "turn"; readonly comparison: GitComparison }
  | {
      readonly kind: "edit";
      /** As the edit tool named it, which may be absolute. */
      readonly path: string;
      /** The blobs `git.blob` reads; absent for a new file, and for a deleted one the new side. */
      readonly old: string | undefined;
      readonly new: string | undefined;
    };

/** The route params that name a scope, as `changesHref` writes them. */
export interface ScopeParams {
  readonly before?: string | undefined;
  readonly after?: string | undefined;
  readonly path?: string | undefined;
  readonly oldBlob?: string | undefined;
  readonly newBlob?: string | undefined;
}

function given(value: string | undefined): string | undefined {
  return value === undefined || value === "" ? undefined : value;
}

/** The scope Changed Files' params name; a chat's whole changes when they name none. */
export function changesScope(params: ScopeParams): ChangesScope {
  const path = given(params.path);
  const oldBlob = given(params.oldBlob);
  const newBlob = given(params.newBlob);
  const before = given(params.before);
  const after = given(params.after);

  if (path !== undefined && (oldBlob !== undefined || newBlob !== undefined)) {
    return { kind: "edit", path, old: oldBlob, new: newBlob };
  }

  if (before !== undefined && after !== undefined) {
    return { kind: "turn", comparison: { old: before, new: after } };
  }

  return { kind: "chat" };
}

/**
 * Changed Files for `chat`: one edit when it kept the blobs its diff needs (the old side unless it
 * made the file, the new side unless it deleted it), else the turn's run when it has both
 * snapshots, else the whole chat.
 */
export function changesHref({
  chat,
  path,
  comparison,
  edit,
}: {
  chat: string;
  path?: string;
  comparison?: GitComparison;
  edit?: Pick<ChatsEditView, "status" | "old" | "new">;
}) {
  const kept =
    edit !== undefined &&
    (edit.status === "added" || edit.old !== undefined) &&
    (edit.status === "deleted" || edit.new !== undefined);

  return {
    pathname: "/changes/[id]",
    params: {
      id: chat,
      ...(path === undefined ? {} : { path }),
      ...(kept
        ? {
            ...(edit.old === undefined ? {} : { oldBlob: edit.old }),
            ...(edit.new === undefined ? {} : { newBlob: edit.new }),
          }
        : comparison === undefined
          ? {}
          : { before: comparison.old, after: comparison.new }),
    },
  } as const;
}
