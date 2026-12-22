import type { IdRun } from "@nyte-ai/sdk/server";
import type { BenchTab } from "../layout/desk.ts";
import type { Layout } from "../layout/tree.ts";
import type { WorkbenchWidth } from "./width.ts";

export type WorkbenchTabId = string;

export type WorkbenchViewKey = string;

export type WorkbenchChangesScope =
  | { readonly kind: "uncommitted" }
  | { readonly kind: "staged" }
  | { readonly kind: "unstaged" }
  | { readonly kind: "thread" }
  | { readonly kind: "turn"; readonly turnId: IdRun }
  | { readonly kind: "branch"; readonly base: string }
  | { readonly kind: "commit"; readonly oid: string; readonly base: string };

/** What each kind of tab keeps. A feature folder adds its own with `declare module`. */
export interface TabFields {
  readonly file: {
    readonly path: string;
    readonly preview: boolean;
  };
  readonly changes: {
    readonly scope: WorkbenchChangesScope;
    readonly selectedPath: string | null;
    readonly pathRevealRevision: number;
    readonly scrollTop: number;
  };
  readonly editor: Readonly<Record<never, never>>;
  readonly unsupported: { readonly stored: BenchTab };
}

export type WorkbenchTabKind = keyof TabFields;

export type KindInput<Kind extends WorkbenchTabKind> = { readonly kind: Kind } & TabFields[Kind];

export type KindTab<Kind extends WorkbenchTabKind> = {
  readonly id: WorkbenchTabId;
} & KindInput<Kind>;

export type WorkbenchTab = { [Kind in WorkbenchTabKind]: KindTab<Kind> }[WorkbenchTabKind];

export type WorkbenchStripTab =
  | Exclude<WorkbenchTab, { readonly kind: "file" | "editor" }>
  | {
      readonly kind: "editor";
      readonly id: typeof EDITOR_SLOT;
      readonly target: WorkbenchTabId;
    };

export const EDITOR_SLOT = "editor";

export function changesScopeValue(scope: WorkbenchChangesScope): string {
  switch (scope.kind) {
    case "uncommitted":
    case "staged":
    case "unstaged":
    case "thread":
      return scope.kind;
    case "turn":
      return `turn:${scope.turnId}`;
    case "branch":
      return `branch:${scope.base}`;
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
  readonly file: WorkbenchTabId | null;
  readonly layout: Layout<string> | null;
  readonly maximized: boolean;
}

export function activeEditorFile(view: WorkbenchViewState): KindTab<"file"> | undefined {
  const files = view.tabs.filter((tab) => tab.kind === "file");

  return files.find((tab) => tab.id === view.active) ?? files.find((tab) => tab.id === view.file);
}

export function tabSlot(tab: WorkbenchTab): string {
  if (tab.kind === "unsupported") return tab.stored.slot ?? tab.id;

  return tab.kind === "file" || tab.kind === "editor" ? EDITOR_SLOT : tab.id;
}
