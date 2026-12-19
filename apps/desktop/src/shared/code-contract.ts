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
  showChat: "nyte-code:show-chat",
  closing: "nyte-code:closing",
} as const;

export type CodeMenuCommand =
  | "settings"
  | "open-folder"
  | "new-file"
  | "quick-open"
  | "command-menu"
  | "save"
  | "close-tab"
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

/** What a switch to Nyte Code brings: the chat to dock, and the file to show by its absolute path. */
export interface CodeLanding {
  readonly chat?: string;
  readonly file?: { readonly path: string; readonly line?: number };
}

/** `window.nyteCode`: how a window opens Nyte Code, and what a Nyte Code window asks of the app. */
export interface CodeBridge {
  /**
   * Shows the folder in Nyte Code: the window already on it, or a new one over this window. That
   * window docks the landing's chat and shows its file, when the file lies inside the folder.
   */
  readonly open: (folder: string, landing?: CodeLanding) => void;
  /** Shows the chat window, opening one when none is left; with `chat`, on that chat. */
  readonly openNyte: (chat?: string) => void;
  /** Opens the Settings window both apps share, on `page` or the page it last showed. */
  readonly openSettings: (page?: string) => void;
  /** Asks for a folder and moves this Nyte Code window to it. Null when the person cancels. */
  readonly openFolder: () => Promise<string | null>;
  readonly onCommand: (listener: (command: CodeMenuCommand) => void) => () => void;
  /** A file opened from Finder, the Dock or a switch, by its path inside this window's folder. */
  readonly onOpenFile: (listener: (path: string, line?: number) => void) => () => void;
  /** A chat the Nyte app asked this window to dock, as it opened Nyte Code on this folder. */
  readonly onShowChat: (listener: (chat: string) => void) => () => void;
  /**
   * Whether this window is closing, asked as its page unloads: a close stops its terminals, a
   * reload leaves them running for the page that loads next.
   */
  readonly closing: () => boolean;
  /** Tabs dragged between Nyte Code windows on one folder. */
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
