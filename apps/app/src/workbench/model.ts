import type { JobId, PartId, SessionId, TurnId, WorkspaceId } from "@nyte-ai/sdk";
import type { IconName } from "@nyte-ai/ui/icon";
import type { ClientCapabilities } from "../contract/client-actions.ts";
import { DEFAULT_WIDTH } from "./width.ts";
import type { WorkbenchWidth } from "./width.ts";

export type WorkbenchTabId = string;

export type EditorGroupId = string;

export type WorkbenchViewKey = string;

export type WorkbenchChangesScope =
  | { readonly kind: "uncommitted" }
  | { readonly kind: "staged" }
  | { readonly kind: "unstaged" }
  | { readonly kind: "thread" }
  | { readonly kind: "turn"; readonly turnId: TurnId }
  | { readonly kind: "commit"; readonly oid: string };

type TerminalOwner =
  | { readonly kind: "user" }
  | { readonly kind: "job"; readonly workspace: WorkspaceId; readonly job: JobId };

interface TabFields {
  readonly terminal: { readonly owner: TerminalOwner };
  readonly file: {
    readonly path: string;
    readonly preview: boolean;
    readonly group: EditorGroupId;
  };
  readonly changes: {
    readonly scope: WorkbenchChangesScope;
    readonly selectedPath: string | null;
    readonly pathRevealRevision: number;
    readonly scrollTop: number;
  };
  readonly browser: {
    readonly url: string;
    readonly surface: string | null;
  };
  readonly canvas: {
    readonly sessionId: SessionId;
    readonly part: PartId;
    readonly title: string;
    readonly pinned: number | null;
  };
  readonly editor: Readonly<Record<never, never>>;
  /** Every design file of the workspace, drawn on one canvas. */
  readonly design: Readonly<Record<never, never>>;
  /** The side chats of the chat in focus. It follows the focus, so it names no chat. */
  readonly side: Readonly<Record<never, never>>;
}

export type WorkbenchTabKind = keyof TabFields;

export type KindInput<Kind extends WorkbenchTabKind> = { readonly kind: Kind } & TabFields[Kind];

export type KindTab<Kind extends WorkbenchTabKind> = {
  readonly id: WorkbenchTabId;
} & KindInput<Kind>;

export type WorkbenchTabInput = { [Kind in WorkbenchTabKind]: KindInput<Kind> }[WorkbenchTabKind];

export type WorkbenchTab = { [Kind in WorkbenchTabKind]: KindTab<Kind> }[WorkbenchTabKind];

export type WorkbenchStripTab =
  | Exclude<WorkbenchTab, { readonly kind: "file" | "editor" }>
  | {
      readonly kind: "editor";
      readonly id: typeof EDITOR_SLOT;
      readonly target: WorkbenchTabId;
    };

export type EditorDrop =
  | { readonly kind: "tab"; readonly id: WorkbenchTabId }
  | { readonly kind: "file"; readonly path: string };

export type EditorTarget =
  | {
      readonly kind: "tabs";
      readonly group: EditorGroupId;
      readonly before: WorkbenchTabId | null;
    }
  | {
      readonly kind: "body";
      readonly group: EditorGroupId;
      readonly zone: "before" | "center" | "after";
    };

export type WorkbenchScope = { readonly kind: "pathless" } | { readonly kind: "project" };

export type LaunchKind = "editor" | "changes" | "design" | "browser" | "terminal" | "side";

interface KindDescriptor<Kind extends WorkbenchTabKind> {
  readonly label: string;
  readonly icon: IconName;
  readonly available: (scope: WorkbenchScope, capabilities: ClientCapabilities) => boolean;
  readonly launch: Kind extends LaunchKind
    ? { readonly policy: "singleton" | "new"; readonly input: KindInput<Kind> }
    : undefined;
  readonly identity: (tab: KindInput<Kind>) => string | undefined;
}

const projectOnly = (scope: WorkbenchScope): boolean => scope.kind === "project";

const always = (): boolean => true;

type WorkbenchKinds = { readonly [Kind in WorkbenchTabKind]: KindDescriptor<Kind> };

export const WORKBENCH_KINDS: WorkbenchKinds = {
  editor: {
    label: "Editor",
    icon: "file",
    available: always,
    launch: { policy: "singleton", input: { kind: "editor" } },
    identity: () => "editor",
  },
  changes: {
    label: "Changes",
    icon: "git-branch",
    available: projectOnly,
    launch: {
      policy: "singleton",
      input: {
        kind: "changes",
        scope: { kind: "uncommitted" },
        selectedPath: null,
        pathRevealRevision: 0,
        scrollTop: 0,
      },
    },
    identity: () => "changes",
  },
  browser: {
    label: "Browser",
    icon: "globe",
    available: (_scope, capabilities) => capabilities.browser,
    launch: { policy: "new", input: { kind: "browser", url: "about:blank", surface: null } },
    identity: (tab) => (tab.surface === null ? `url:${tab.url}` : `surface:${tab.surface}`),
  },
  terminal: {
    label: "Terminal",
    icon: "console",
    available: always,
    launch: { policy: "new", input: { kind: "terminal", owner: { kind: "user" } } },
    identity: (tab) =>
      tab.owner.kind === "job" ? `${tab.owner.workspace}:${tab.owner.job}` : undefined,
  },
  file: {
    label: "File",
    icon: "file",
    available: always,
    launch: undefined,
    identity: (tab) => `${tab.group}\n${tab.path}`,
  },
  design: {
    label: "Design",
    icon: "bezier-pointer",
    available: always,
    launch: { policy: "singleton", input: { kind: "design" } },
    identity: () => "design",
  },
  canvas: {
    label: "Canvas",
    icon: "canvas-grid",
    available: always,
    launch: undefined,
    identity: (tab) => `${tab.sessionId}:${tab.part}`,
  },
  side: {
    label: "Side Chat",
    icon: "bubble-question",
    available: always,
    launch: { policy: "singleton", input: { kind: "side" } },
    identity: () => "side",
  },
};

export function workbenchTabAvailable(
  scope: WorkbenchScope,
  kind: WorkbenchTabKind,
  capabilities: ClientCapabilities,
): boolean {
  return WORKBENCH_KINDS[kind].available(scope, capabilities);
}

function tabIdentity<Kind extends WorkbenchTabKind>(tab: KindInput<Kind>): string | undefined {
  return WORKBENCH_KINDS[tab.kind].identity(tab);
}

export function matchingTab(
  tabs: readonly WorkbenchTab[],
  input: WorkbenchTabInput,
): WorkbenchTab | undefined {
  const identity = tabIdentity(input);

  if (identity === undefined) return undefined;

  return tabs.find((tab) => tab.kind === input.kind && tabIdentity(tab) === identity);
}

export function workbenchTabLabel(tab: WorkbenchTab): string {
  if (tab.kind === "file") return tab.path.split(/[\\/]/).at(-1) ?? tab.path;

  if (tab.kind === "canvas") return tab.title;

  return WORKBENCH_KINDS[tab.kind].label;
}

export function browserSurface(tab: KindTab<"browser">): string {
  return tab.surface ?? tab.id;
}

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
      return `commit:${scope.oid}`;
    default: {
      const _exhaustive: never = scope;

      return _exhaustive;
    }
  }
}

export type WorkbenchLayout =
  | { readonly kind: "split" }
  | {
      readonly kind: "maximized";
      readonly showing: "workbench" | "chat";
      /** Maximized only because the stage can't hold two panes; it splits again once it can. */
      readonly narrow: boolean;
    };

export const SPLIT_LAYOUT = Object.freeze({ kind: "split" }) satisfies WorkbenchLayout;

export const MAXIMIZED_WORKBENCH_LAYOUT = Object.freeze({
  kind: "maximized",
  showing: "workbench",
  narrow: false,
}) satisfies WorkbenchLayout;

export const NARROW_LAYOUT = Object.freeze({
  kind: "maximized",
  showing: "workbench",
  narrow: true,
}) satisfies WorkbenchLayout;

export const WORKBENCH_CHAT_TAB = "chat";

export const EDITOR_SLOT = "editor";

export function workbenchShowsChat(layout: WorkbenchLayout): boolean {
  return layout.kind === "maximized" && layout.showing === "chat";
}

export function revealWorkbench(layout: WorkbenchLayout): WorkbenchLayout {
  return layout.kind === "maximized" && layout.showing === "chat"
    ? { ...layout, showing: "workbench" }
    : layout;
}

export function workbenchNarrow(layout: WorkbenchLayout): boolean {
  return layout.kind === "maximized" && layout.narrow;
}

interface EditorGroup {
  readonly id: EditorGroupId;
  readonly active: WorkbenchTabId | null;
}

export const FIRST_GROUP: EditorGroupId = "first";

export type WorkbenchBrowse =
  | { readonly kind: "follow" }
  | { readonly kind: "workspace"; readonly id: WorkspaceId };

export const FOLLOW_BROWSE = Object.freeze({ kind: "follow" }) satisfies WorkbenchBrowse;

/** The panel under the Editor where the workbench is the window's main area. Every other tab opens in it. */
export interface WorkbenchDock {
  readonly open: boolean;
  /** The tab it shows. A closed or missing tab falls back to the last one. */
  readonly active: WorkbenchTabId | null;
  readonly height: number;
  readonly maximized: boolean;
}

export const DEFAULT_DOCK = Object.freeze({
  open: false,
  active: null,
  height: 280,
  maximized: false,
}) satisfies WorkbenchDock;

export interface WorkbenchViewState {
  readonly tabs: readonly WorkbenchTab[];
  readonly active: WorkbenchTabId | null;
  readonly groups: readonly EditorGroup[];
  readonly group: EditorGroupId;
  readonly expanded: boolean;
  readonly collapsed: "floating" | "compact";
  readonly layout: WorkbenchLayout;
  readonly width: WorkbenchWidth;
  readonly sidebars: readonly string[];
  readonly browse: WorkbenchBrowse;
  readonly dock: WorkbenchDock;
}

export interface WorkbenchSnapshot {
  readonly views: ReadonlyMap<WorkbenchViewKey, WorkbenchViewState>;
}

export const DEFAULT_VIEW = Object.freeze({
  tabs: Object.freeze([]),
  active: null,
  expanded: false,
  collapsed: "floating",
  layout: SPLIT_LAYOUT,
  width: DEFAULT_WIDTH,
  sidebars: Object.freeze([]),
  groups: Object.freeze([Object.freeze({ id: FIRST_GROUP, active: null })]),
  group: FIRST_GROUP,
  browse: FOLLOW_BROWSE,
  dock: DEFAULT_DOCK,
}) satisfies WorkbenchViewState;

export function activeEditorFile(view: WorkbenchViewState): KindTab<"file"> | undefined {
  const selected = view.groups.find((group) => group.id === view.group)?.active;
  const files = view.tabs.filter((tab) => tab.kind === "file");

  return (
    files.find((tab) => tab.group === view.group && tab.id === selected) ??
    files.find((tab) => tab.group === view.group)
  );
}

export function tabSlot(tab: WorkbenchTab): string {
  return tab.kind === "file" || tab.kind === "editor" ? EDITOR_SLOT : tab.id;
}
