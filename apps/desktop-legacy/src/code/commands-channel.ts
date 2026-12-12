export const COMMAND_CHANNEL = {
  command: "nyte:code:command",
  openFolder: "nyte:code:open-folder",
  setTitle: "nyte:code:set-title",
  serverReady: "nyte:code:server-ready",
} as const;

export const WINDOW_CHANNEL = {
  dragMove: "nyte:code:window:drag-move",
  dragCancel: "nyte:code:window:drag-cancel",
  commitDrop: "nyte:code:window:commit-drop",
  dragHover: "nyte:code:window:drag-hover",
  acceptTab: "nyte:code:window:accept-tab",
  closeWindow: "nyte:code:window:close",
  newWindow: "nyte:code:window:new",
  setFolder: "nyte:code:window:set-folder",
} as const;

export type MenuCommand =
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
  | "go-to-definition"
  | "find-references"
  | "format-document"
  | "toggle-sidebar"
  | "view-files"
  | "view-search"
  | "view-changes"
  | "view-outline"
  | "toggle-problems"
  | "toggle-terminal"
  | "split-right"
  | "split-down"
  | "toggle-zoom"
  | "close-pane";

export type TabPayload =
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

export interface TabTransferPayload {
  readonly folder: string;
  readonly tab: TabPayload;
}

export interface DragMovePayload {
  readonly dragId: string;
  readonly folder: string;
  readonly label: string;
}

export interface CommitDropPayload {
  readonly dragId: string;
  readonly transfer: TabTransferPayload;
  readonly grabOffset: { readonly x: number; readonly y: number };
  readonly onlyTab: boolean;
}

export interface DragHoverEvent {
  readonly dragId: string;
  readonly localX: number;
  readonly localY: number;
  readonly label: string;
}

export interface AcceptTabEvent {
  readonly localX: number;
  readonly localY: number;
  readonly transfer: TabTransferPayload;
}

export interface CommitDropResult {
  readonly outcome: "merged" | "torn-off" | "repositioned" | "cancelled";
  readonly shouldCloseSource?: boolean;
}
