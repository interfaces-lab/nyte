export type ShellTheme = "system" | "light" | "dark";

export type ShellMenuCommand =
  | "about"
  | "new-chat"
  | "split-right"
  | "split-down"
  | "close-pane"
  | "toggle-sidebar"
  | "search"
  | "focus-composer"
  | "zoom-in"
  | "zoom-out"
  | "zoom-reset"
  | "settings"
  | "open-code";

export interface ShellAppInfo {
  readonly name: string;
  readonly version: string;
  readonly os: string;
  readonly arch: string;
  readonly electron: string;
  readonly chrome: string;
}

export interface ShellNotification {
  readonly title: string;
  readonly body?: string;
  readonly silent?: boolean;
}

export interface ShellUpdateStatus {
  readonly status: "idle" | "available" | "unavailable";
  readonly version?: string;
}

/** The font families installed on this computer, by whether their glyphs share one width. */
export interface ShellFontCatalog {
  readonly sans: readonly string[];
  readonly monospace: readonly string[];
}

/**
 * What the desktop app's main process does for a window, exposed as `window.nyteShell`. Main
 * checks every argument; the window trusts what main answers. A window's page comes from the
 * server, which keeps running an older build while it finishes a run after the app updates, so a
 * method stays here until no released renderer calls it.
 */
export interface ShellBridge {
  readonly platform: string;
  pickFolder(defaultPath?: string): Promise<string | null>;
  /** Where a dropped or pasted file lives on disk; empty when it has no path, such as a file made in the page. */
  pathForFile(file: File): string;
  openExternal(url: string): Promise<void>;
  revealInFolder(path: string): Promise<void>;
  setTheme(theme: ShellTheme): Promise<void>;
  newWindow(url?: string): Promise<void>;
  setWindowTitle(title: string): void;
  windowReady(): void;
  onFullscreenChange(listener: (fullscreen: boolean) => void): () => void;
  getZoom(): Promise<number>;
  setZoom(factor: number): Promise<void>;
  resetZoom(): Promise<void>;
  onZoomChange(listener: (factor: number) => void): () => void;
  /**
   * Shows a system notification, unless a Nyte window is focused; clicking it brings this window
   * forward. Main tells of chats itself, once for every window, so a notification that names a
   * chat with `chatId`, as a renderer from v0.4.1 or before sends for its alerts, shows nothing.
   */
  notify(input: ShellNotification): Promise<void>;
  /** A clicked notification or a chat picked in the menu bar hands this window the chat to open. */
  onNotificationClick(listener: (chatId: string) => void): () => void;
  onMenuCommand(listener: (command: ShellMenuCommand) => void): () => void;
  /** A folder opened in Nyte from Finder or the Dock: this window starts a new chat in it. */
  onOpenFolder(listener: (folder: string) => void): () => void;
  getAppInfo(): Promise<ShellAppInfo>;
  checkForUpdates(): Promise<ShellUpdateStatus>;
  listFonts(): Promise<ShellFontCatalog>;
  /** What a renderer from v0.4.1 or before copies with; newer ones use `navigator.clipboard`. */
  writeClipboardText(text: string): Promise<void>;
}

export const SHELL_CHANNELS = {
  pickFolder: "nyte-shell:pick-folder",
  openExternal: "nyte-shell:open-external",
  revealInFolder: "nyte-shell:reveal-in-folder",
  setTheme: "nyte-shell:set-theme",
  newWindow: "nyte-shell:new-window",
  setWindowTitle: "nyte-shell:set-window-title",
  windowReady: "nyte-shell:window-ready",
  onFullscreenChange: "nyte-shell:fullscreen-changed",
  getZoom: "nyte-shell:get-zoom",
  setZoom: "nyte-shell:set-zoom",
  resetZoom: "nyte-shell:reset-zoom",
  onZoomChange: "nyte-shell:zoom-changed",
  notify: "nyte-shell:notify",
  onNotificationClick: "nyte-shell:notification-click",
  onMenuCommand: "nyte-shell:menu-command",
  onOpenFolder: "nyte-shell:open-folder",
  getAppInfo: "nyte-shell:get-app-info",
  checkForUpdates: "nyte-shell:check-for-updates",
  listFonts: "nyte-shell:list-fonts",
  writeClipboardText: "nyte-shell:write-clipboard-text",
} as const satisfies Record<
  Exclude<keyof ShellBridge, "platform" | "pathForFile">,
  `nyte-shell:${string}`
>;
