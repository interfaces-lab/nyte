import type { IdRun } from "@nyte-ai/sdk/server";
import { DEFAULT_WIDTH } from "./width.ts";
import type { WorkbenchWidth } from "./width.ts";

export type WorkbenchTabId = string;

/** The folder a workbench view belongs to; each chat folder keeps its own. */
export type WorkbenchViewKey = string;

/**
 * What the Changes tab compares. A turn is a run here: the new server records changes per run, as
 * `changes.before` and `changes.after`. A commit carries the commit it is compared against, its
 * first parent or the empty tree.
 */
export type WorkbenchChangesScope =
  | { readonly kind: "uncommitted" }
  | { readonly kind: "staged" }
  | { readonly kind: "unstaged" }
  | { readonly kind: "thread" }
  | { readonly kind: "turn"; readonly turnId: IdRun }
  | { readonly kind: "commit"; readonly oid: string; readonly base: string };

interface TabFields {
  readonly changes: {
    readonly scope: WorkbenchChangesScope;
    readonly selectedPath: string | null;
    readonly pathRevealRevision: number;
    readonly scrollTop: number;
  };
}

export type WorkbenchTabKind = keyof TabFields;

export type KindInput<Kind extends WorkbenchTabKind> = { readonly kind: Kind } & TabFields[Kind];

export type KindTab<Kind extends WorkbenchTabKind> = {
  readonly id: WorkbenchTabId;
} & KindInput<Kind>;

export type WorkbenchTab = { [Kind in WorkbenchTabKind]: KindTab<Kind> }[WorkbenchTabKind];

export function changesScopeValue(scope: WorkbenchChangesScope): string {
  switch (scope.kind) {
    case "uncommitted":
    case "staged":
    case "unstaged":
    case "thread":
      return scope.kind;
    case "turn":
      return `turn:${scope.turnId}`;
    case "commit":
      return `commit:${scope.oid}:${scope.base}`;
    default: {
      const _exhaustive: never = scope;

      return _exhaustive;
    }
  }
}

export interface WorkbenchViewState {
  readonly tabs: readonly WorkbenchTab[];
  readonly active: WorkbenchTabId | null;
  readonly expanded: boolean;
  readonly width: WorkbenchWidth;
  readonly sidebars: readonly string[];
}

export const DEFAULT_VIEW = Object.freeze({
  tabs: Object.freeze([]),
  active: null,
  expanded: false,
  width: DEFAULT_WIDTH,
  sidebars: Object.freeze([]),
}) satisfies WorkbenchViewState;

export function tabSlot(tab: WorkbenchTab): string {
  return tab.id;
}
