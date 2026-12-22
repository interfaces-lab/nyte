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
  /** Restarts into a waiting update once Nyte is out of sight. Absent from an app that can't. */
  readonly installUpdates?: boolean;
}

/** What opens code and text files from Finder: Nyte, another app, or nothing Nyte can change here. */
export type ShellDefaultApp =
  | { readonly kind: "unavailable" }
  | { readonly kind: "nyte" }
  | { readonly kind: "other"; readonly name?: string };

/** A build `pnpm install:desktop` put beside the app, which Restart to Update swaps in. */
export interface ShellStagedBuild {
  readonly version: string;
  /** When it was built, as an ISO time. */
  readonly builtAt: string;
  /** The commit it was built from, and whether the tree had changes on top. */
  readonly source: { readonly commit: string; readonly dirty: boolean };
  /** What changed since the installed build: `app`, `server`, `engine` or `tui`. */
  readonly parts: readonly string[];
}

/** This copy of Nyte and its updates. */
export interface ShellUpdates {
  readonly version: string;
  readonly channel: UpdateChannel;
  readonly state: UpdateState;
  /** Why this copy can't update, such as being a development build; nothing when it can. */
  readonly unavailable?: string;
  /** When the last check for an update finished, as an ISO time. */
  readonly checkedAt?: string;
  /** A local build staged to replace this one; it never goes through `state`. */
  readonly staged?: ShellStagedBuild;
}

export interface ShellServerBuild {
  readonly version: string;
  readonly build: string;
}

/** The server build that runs beside the one this app would start; they differ until it restarts. */
export interface ShellServerDrift {
  /** Nothing while no server answers. */
  readonly running?: ShellServerBuild;
  readonly installed: ShellServerBuild;
}

/** One thing the server is held up by before it can restart on this app's build. */
export type ShellServerWait =
  /** Chats a restart would stop. `provider` is the ID of the agent that runs them, such as `claude-code`; absent for chats in the middle of a tool call. */
  | { readonly kind: "chats"; readonly count: number; readonly provider?: string }
  /** A terminal whose command would end. `name` is empty when it can't be read. */
  | { readonly kind: "terminal"; readonly name: string }
  /** An open file with unsaved text, by its name. */
  | { readonly kind: "file"; readonly name: string }
  /** Nothing would be lost, but the windows reload with the server and Nyte is in front. */
  | { readonly kind: "in_front" }
  /** The server is too old to say what a restart would lose. */
  | { readonly kind: "unknown" };

/** Where the server stands after the app updated. It restarts on this app's build by itself once nothing would be lost. */
export type ShellServerUpdate =
  | { readonly kind: "current" }
  | { readonly kind: "waiting"; readonly on: readonly ShellServerWait[] }
  | { readonly kind: "restarting" };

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
  /** Whether this window's Editor holds text that isn't on disk. Absent from an app that doesn't ask. */
  setUnsaved?(unsaved: boolean): void;
  onFullscreenChange(listener: (fullscreen: boolean) => void): () => void;
  /** Whether this window is the active one. The page's own focus isn't enough: a browser page inside the window takes it. */
  onActiveChange(listener: (active: boolean) => void): () => void;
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
  /** A folder or file opened in Nyte from Finder, the Dock, or `open`. */
  onOpenFolder(listener: (folder: string, file?: string) => void): () => void;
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
  /** Restarts into the staged build when there is one, else asks to restart into the update that is ready. */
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
  /** Which server build runs, and which one this app would start. */
  getServerDrift(): Promise<ShellServerDrift>;
  /** Whether the server still has to restart to finish an update. Absent from an app that doesn't finish updates by itself. */
  getServerUpdate?(): Promise<ShellServerUpdate>;
  /** Hands this window the state of the server's update whenever it changes. */
  onServerUpdateChange?(listener: (update: ShellServerUpdate) => void): () => void;
  /** Restarts the server on this app's build, then reloads the windows. */
  restartServer(): Promise<void>;
  /** Stops the server and waits until it has exited. */
  stopServer(): Promise<void>;
  /** Starts this app's build of the server when none runs. */
  startServer(): Promise<void>;
}

export const SHELL_CHANNELS = {
  pickFolder: "nyte-shell:pick-folder",
  openExternal: "nyte-shell:open-external",
  revealInFolder: "nyte-shell:reveal-in-folder",
  setTheme: "nyte-shell:set-theme",
  newWindow: "nyte-shell:new-window",
  setWindowTitle: "nyte-shell:set-window-title",
  windowReady: "nyte-shell:window-ready",
  setUnsaved: "nyte-shell:set-unsaved",
  onFullscreenChange: "nyte-shell:fullscreen-changed",
  onActiveChange: "nyte-shell:active-changed",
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
  getServerDrift: "nyte-shell:get-server-drift",
  getServerUpdate: "nyte-shell:get-server-update",
  onServerUpdateChange: "nyte-shell:server-update-changed",
  restartServer: "nyte-shell:restart-server",
  stopServer: "nyte-shell:stop-server",
  startServer: "nyte-shell:start-server",
} as const satisfies Record<
  Exclude<keyof ShellBridge, "platform" | "pathForFile">,
  `nyte-shell:${string}`
>;
