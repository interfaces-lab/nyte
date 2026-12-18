import type { UpdateChannel, UpdateState } from "./update-state.ts";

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

/** One of the two apps: Nyte, the chats, or Nyte Code, the editor. */
export type ShellApp = "nyte" | "code";

/** The General page's settings, kept by main for every window and for launch. */
export interface ShellGeneralSettings {
  /** Where a folder or file opened from Finder, the Dock or `open` goes. */
  readonly openIn: ShellApp;
  /** The window a launch or a Dock click with nothing to open shows. */
  readonly startWith: ShellApp;
}

/** What opens code and text files from Finder: Nyte, another app, or nothing Nyte can change here. */
export type ShellDefaultApp =
  | { readonly kind: "unavailable" }
  | { readonly kind: "nyte" }
  | { readonly kind: "other"; readonly name?: string };

/** This copy of Nyte and its updates. */
export interface ShellUpdates {
  readonly version: string;
  readonly channel: UpdateChannel;
  readonly state: UpdateState;
  /** Why this copy can't update, such as being a development build; nothing when it can. */
  readonly unavailable?: string;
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
  /**
   * Opens the Settings window, the one both apps share, or brings it to the front. With `page`, it
   * shows that page; without, the page it last showed.
   */
  openSettings(page?: string): void;
  /** The Settings window was asked to show another page while it was open. */
  onSettingsPage(listener: (page: string) => void): () => void;
  getAppInfo(): Promise<ShellAppInfo>;
  checkForUpdates(): Promise<ShellUpdateStatus>;
  getGeneralSettings(): Promise<ShellGeneralSettings>;
  setGeneralSettings(change: Partial<ShellGeneralSettings>): Promise<ShellGeneralSettings>;
  /** Hands this window the General settings whenever any window changes them. */
  onGeneralSettingsChange(listener: (settings: ShellGeneralSettings) => void): () => void;
  getDefaultApp(): Promise<ShellDefaultApp>;
  /** Makes Nyte the app Finder opens code and text files with, and answers what opens them after. */
  makeDefaultApp(): Promise<ShellDefaultApp>;
  getUpdates(): Promise<ShellUpdates>;
  /** Checks for an update and downloads one it finds, with no dialog; `onUpdatesChange` tells each step. */
  findUpdate(): Promise<void>;
  /** Asks to restart into the update that is ready. */
  restartToUpdate(): Promise<void>;
  setUpdateChannel(channel: UpdateChannel): Promise<void>;
  /** Hands this window its updates whenever their state or channel changes. */
  onUpdatesChange(listener: (updates: ShellUpdates) => void): () => void;
  listFonts(): Promise<ShellFontCatalog>;
  /** The system's accent colour as `#rrggbb`, or `null` where the system has none to report. */
  getAccentColor(): Promise<string | null>;
  /** Hands this window the system's accent colour whenever the owner changes it. */
  onAccentColorChange(listener: (color: string | null) => void): () => void;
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
  openSettings: "nyte-shell:open-settings",
  onSettingsPage: "nyte-shell:settings-page",
  getAppInfo: "nyte-shell:get-app-info",
  checkForUpdates: "nyte-shell:check-for-updates",
  getGeneralSettings: "nyte-shell:get-general-settings",
  setGeneralSettings: "nyte-shell:set-general-settings",
  onGeneralSettingsChange: "nyte-shell:general-settings-changed",
  getDefaultApp: "nyte-shell:get-default-app",
  makeDefaultApp: "nyte-shell:make-default-app",
  getUpdates: "nyte-shell:get-updates",
  findUpdate: "nyte-shell:find-update",
  restartToUpdate: "nyte-shell:restart-to-update",
  setUpdateChannel: "nyte-shell:set-update-channel",
  onUpdatesChange: "nyte-shell:updates-changed",
  listFonts: "nyte-shell:list-fonts",
  getAccentColor: "nyte-shell:get-accent-color",
  onAccentColorChange: "nyte-shell:accent-color-changed",
  writeClipboardText: "nyte-shell:write-clipboard-text",
} as const satisfies Record<
  Exclude<keyof ShellBridge, "platform" | "pathForFile">,
  `nyte-shell:${string}`
>;
