import { describeError } from "../computers/connection.ts";
import type { FileGroup } from "./diff-lines.ts";

export type MissingChanges =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly message: string; readonly retry?: () => void };

export type ChangesView =
  | MissingChanges
  | { readonly kind: "empty"; readonly description: string }
  | {
      readonly kind: "files";
      readonly groups: readonly FileGroup[];
      readonly updated: string | undefined;
      readonly refresh: () => Promise<unknown>;
      readonly missing?: MissingChanges;
    };

interface Read {
  readonly isPending: boolean;
  readonly isError: boolean;
  readonly error: unknown;
  readonly refetch: () => Promise<unknown>;
}

export const LOADING: MissingChanges = { kind: "loading" };

export function queryFailed({ error, refetch }: Pick<Read, "error" | "refetch">): MissingChanges {
  return { kind: "failed", message: describeError(error), retry: () => void refetch() };
}

export function missingReads(reads: readonly Read[]): MissingChanges | undefined {
  const failed = reads.filter((read) => read.isError);

  if (failed[0] !== undefined) {
    return queryFailed({
      error: failed[0].error,
      refetch: () => Promise.all(failed.map((read) => read.refetch())),
    });
  }

  return reads.some((read) => read.isPending) ? LOADING : undefined;
}

export function withMissing(view: ChangesView, missing: MissingChanges | undefined): ChangesView {
  if (missing === undefined) return view;

  if (view.kind === "empty") return missing;

  return view.kind === "files" ? { ...view, missing } : view;
}
