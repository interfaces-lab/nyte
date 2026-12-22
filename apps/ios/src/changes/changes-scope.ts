import type { ChatsEditView } from "@nyte-ai/sdk/server";
import type { GitComparison } from "@nyte-ai/sdk/view";

export type ChangesScope =
  | { readonly kind: "chat" }
  | { readonly kind: "turn"; readonly comparison: GitComparison }
  | {
      readonly kind: "edit";
      readonly path: string;
      readonly old: string | undefined;
      readonly new: string | undefined;
    };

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
