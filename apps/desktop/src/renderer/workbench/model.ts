import type { IdChat, IdRun, IdTerminal } from "@nyte-ai/sdk/server";
import type { IconName } from "@nyte-ai/ui/icon";
import { browserBridge } from "../browser/browser-bridge.ts";
import type { Layout } from "../layout/tree.ts";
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

/**
 * Whose terminal a tab shows: a shell the person opened, or a job an agent started in the
 * background, which the tab shows read-only. Both are server terminals, by ID.
 */
export type TerminalOwner = "user" | "job";

interface TabFields {
  readonly terminal: { readonly terminal: IdTerminal; readonly owner: TerminalOwner };
  /** An open file, by absolute path. The Editor tab shows the file tabs. */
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
  /** The Editor with no file open: its empty state and explorer. */
  readonly editor: Readonly<Record<never, never>>;
  /** A web page. An agent's page keeps the surface main named it by; a page the person opened uses the tab's ID. */
  readonly browser: {
    readonly url: string;
    readonly surface: string | null;
  };
  /** The side chats of the chat on screen. It follows that chat, so it names none. */
  readonly side: Readonly<Record<never, never>>;
  /** One version of a chat's canvas, pinned: it stays on that version when the canvas gets newer ones. */
  readonly canvas: {
    readonly chat: IdChat;
    readonly canvas: string;
    readonly version: number;
  };
}

export type WorkbenchTabKind = keyof TabFields;

export type KindInput<Kind extends WorkbenchTabKind> = { readonly kind: Kind } & TabFields[Kind];

export type KindTab<Kind extends WorkbenchTabKind> = {
  readonly id: WorkbenchTabId;
} & KindInput<Kind>;

export type WorkbenchTab = { [Kind in WorkbenchTabKind]: KindTab<Kind> }[WorkbenchTabKind];

/** A tab in the panel's strip: every tab but the files, which show as one Editor tab. */
export type WorkbenchStripTab =
  | Exclude<WorkbenchTab, { readonly kind: "file" | "editor" }>
  | {
      readonly kind: "editor";
      readonly id: typeof EDITOR_SLOT;
      readonly target: WorkbenchTabId;
    };

export type LaunchKind = "editor" | "changes" | "terminal" | "browser";

export const WORKBENCH_KINDS = {
  editor: { label: "Editor", icon: "file-text" },
  changes: { label: "Changes", icon: "git-branch" },
  terminal: { label: "Terminal", icon: "console" },
  browser: { label: "Browser", icon: "globe" },
  side: { label: "Side Chat", icon: "bubble-question" },
  canvas: { label: "Canvas", icon: "canvas-grid" },
  file: { label: "File", icon: "file" },
} as const satisfies Record<WorkbenchTabKind, { readonly label: string; readonly icon: IconName }>;

export const LAUNCH_KINDS: readonly LaunchKind[] = [
  "editor",
  "changes",
  ...(browserBridge() === undefined ? [] : (["browser"] as const)),
  "terminal",
];

export function browserSurface(tab: KindTab<"browser">): string {
  return tab.surface ?? tab.id;
}

/** The Browser tab already showing this page: the agent's surface, or the same address. */
export function matchingBrowserTab(
  tabs: readonly WorkbenchTab[],
  input: KindInput<"browser">,
): KindTab<"browser"> | undefined {
  return tabs.find(
    (tab): tab is KindTab<"browser"> =>
      tab.kind === "browser" &&
      (input.surface === null
        ? tab.surface === null && tab.url === input.url
        : tab.surface === input.surface),
  );
}

/** The Canvas tab already pinned to this version of this canvas. */
export function matchingCanvasTab(
  tabs: readonly WorkbenchTab[],
  input: KindInput<"canvas">,
): KindTab<"canvas"> | undefined {
  return tabs.find(
    (tab): tab is KindTab<"canvas"> =>
      tab.kind === "canvas" &&
      tab.chat === input.chat &&
      tab.canvas === input.canvas &&
      tab.version === input.version,
  );
}

/** The tab that shows a job's terminal, so opening the job again shows it there. */
export function jobTerminalTab(
  tabs: readonly WorkbenchTab[],
  terminal: IdTerminal,
): KindTab<"terminal"> | undefined {
  return tabs.find(
    (tab): tab is KindTab<"terminal"> =>
      tab.kind === "terminal" && tab.owner === "job" && tab.terminal === terminal,
  );
}

export function workbenchTabLabel(tab: WorkbenchTab | WorkbenchStripTab): string {
  if (tab.kind === "file") return tab.path.split(/[\\/]/).at(-1) ?? tab.path;

  if (tab.kind === "canvas") return `${WORKBENCH_KINDS.canvas.label} v${String(tab.version)}`;

  return WORKBENCH_KINDS[tab.kind].label;
}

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
  /** The file the Editor showed last, kept while another tab is active; the old editor group's `active`. */
  readonly file: WorkbenchTabId | null;
  /**
   * The body's groups, a pane per slot whose ID and content are the slot: the desk's layout, with
   * this device's focus. Null with no tabs.
   */
  readonly layout: Layout<string> | null;
  /** The workbench takes the whole stage and the chat hides. */
  readonly maximized: boolean;
}

/** The file the Editor shows: the active tab when it is a file, else the last file shown. */
export function activeEditorFile(view: WorkbenchViewState): KindTab<"file"> | undefined {
  const files = view.tabs.filter((tab) => tab.kind === "file");

  return files.find((tab) => tab.id === view.active) ?? files.find((tab) => tab.id === view.file);
}

/** Files and the Editor share one slot, the Editor panel. */
export function tabSlot(tab: WorkbenchTab): string {
  return tab.kind === "file" || tab.kind === "editor" ? EDITOR_SLOT : tab.id;
}
