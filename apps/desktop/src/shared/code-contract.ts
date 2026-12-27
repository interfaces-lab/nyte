export const CODE_CHANNELS = {
  open: "nyte-code:open",
  openNyte: "nyte-code:open-nyte",
  command: "nyte-code:command",
  openFolder: "nyte-code:open-folder",
  dragMove: "nyte-code:drag-move",
  dragCancel: "nyte-code:drag-cancel",
  commitDrop: "nyte-code:commit-drop",
  dragHover: "nyte-code:drag-hover",
  acceptTab: "nyte-code:accept-tab",
  newWindow: "nyte-code:new-window",
  closeWindow: "nyte-code:close-window",
  openFile: "nyte-code:open-file",
  closing: "nyte-code:closing",
} as const;

export type CodeMenuCommand =
  | "settings"
  | "open-folder"
  | "new-file"
  | "quick-open"
  | "command-menu"
  | "save"
  | "save-all"
  | "close-tab"
  | "next-tab"
  | "previous-tab"
  | "last-tab"
  | "go-back"
  | "go-forward"
  | "find"
  | "find-replace"
  | "go-to-symbol"
  | "go-to-line"
  | "go-to-workspace-symbol"
  | "go-to-definition"
  | "go-to-type-definition"
  | "go-to-implementation"
  | "find-references"
  | "call-hierarchy"
  | "format-document"
  | "organize-imports"
  | "change-language-mode"
  | "toggle-sidebar"
  | "view-files"
  | "view-search"
  | "view-changes"
  | "view-outline"
  | "toggle-problems"
  | "toggle-terminal"
  | "toggle-chat"
  | "split-right"
  | "split-down"
  | "toggle-zoom"
  | "close-pane";

export type CodeTab =
  | {
      readonly kind: "file";
      readonly path: string;
      readonly line?: number;
      readonly preview?: boolean;
    }
  | {
      readonly kind: "diff";
      readonly path: string;
      readonly style: "unified" | "split";
      readonly scope?: "staged" | "unstaged";
      readonly preview?: boolean;
    };

export interface CodeTabTransfer {
  readonly folder: string;
  readonly tab: CodeTab;
}

export interface CodeDragMove {
  readonly dragId: string;
  readonly folder: string;
  readonly label: string;
}

export interface CodeCommitDrop {
  readonly dragId: string;
  readonly transfer: CodeTabTransfer;
  readonly grabOffset: { readonly x: number; readonly y: number };
  readonly onlyTab: boolean;
}

export interface CodeDragHover {
  readonly dragId: string;
  readonly localX: number;
  readonly localY: number;
  readonly label: string;
}

export interface CodeAcceptTab {
  readonly localX: number;
  readonly localY: number;
  readonly transfer: CodeTabTransfer;
}

export interface CodeCommitDropResult {
  readonly outcome: "merged" | "torn-off" | "repositioned" | "cancelled";
  readonly shouldCloseSource?: boolean;
}

export interface CodeFile {
  readonly path: string;
  readonly line?: number;
}

export interface CodeBridge {
  readonly open: (folder: string, file?: CodeFile) => void;
  readonly openNyte: (chat?: string) => void;
  /** Turns the window to a folder: the one given, or one the user picks on this machine. */
  readonly openFolder: (folder?: string) => Promise<string | null>;
  readonly onCommand: (listener: (command: CodeMenuCommand) => void) => () => void;
  readonly onOpenFile: (listener: (path: string, line?: number) => void) => () => void;
  readonly closing: () => boolean;
  readonly windows: {
    readonly dragMove: (payload: CodeDragMove) => void;
    readonly dragCancel: (dragId: string) => void;
    readonly commitDrop: (payload: CodeCommitDrop) => Promise<CodeCommitDropResult>;
    readonly closeWindow: () => void;
    readonly newWindow: () => void;
    readonly onDragHover: (listener: (event: CodeDragHover | null) => void) => () => void;
    readonly onAcceptTab: (listener: (event: CodeAcceptTab) => void) => () => void;
  };
}

declare global {
  interface Window {
    nyteCode?: CodeBridge;
  }
}
