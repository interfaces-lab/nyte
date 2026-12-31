import type { UpdateChannel, UpdateState } from "./update-state.ts";

export type ShellTheme = "system" | "light" | "dark";

export type ShellMenuCommand =
  | "about"
  | "new-chat"
  | "split-right"
  | "split-down"
  | "close-pane"
  | "open-folder"
  | "archive-chat"
  | "toggle-sidebar"
  | "search"
  | "focus-composer"
  | "next-chat"
  | "previous-chat"
  | "next-needing-you"
  | "zoom-in"
  | "zoom-out"
  | "zoom-reset"
  | "settings"
  | "open-code";

/** What only a window that is already open can do. */
export const WINDOW_COMMANDS: readonly ShellMenuCommand[] = [
  "archive-chat",
  "split-right",
  "split-down",
  "close-pane",
  "toggle-sidebar",
  "focus-composer",
  "next-chat",
  "previous-chat",
  "next-needing-you",
  "zoom-reset",
  "zoom-in",
  "zoom-out",
];

/** What the menu bar shows for a window, by the command each item runs. */
export interface ShellMenuState {
  /** Commands that would do nothing now. The menu bar dims them. */
  readonly off: readonly string[];
  /** Commands named by what they would do now, such as Hide Sidebar. */
  readonly names: Readonly<Record<string, string>>;
}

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

export type ShellApp = "nyte" | "code";

export type ShellFrontend =
  | { readonly kind: "default" }
  | { readonly kind: "build"; readonly folder: string }
  | { readonly kind: "server"; readonly url: string };

export type ShellDockIcon = "system" | "day" | "night";

export interface ShellGeneralSettings {
  readonly openIn: ShellApp;
  readonly startWith: ShellApp;
  readonly installUpdates?: boolean;
  readonly dockIcon?: ShellDockIcon;
  readonly menuBarIcon?: boolean;
  readonly onboarded?: boolean;
}

export type ShellDefaultApp =
  | { readonly kind: "unavailable" }
  | { readonly kind: "nyte" }
  | { readonly kind: "other"; readonly name?: string };

export interface ShellStagedBuild {
  readonly version: string;
  readonly builtAt: string;
  readonly source: { readonly commit: string; readonly dirty: boolean };
  readonly parts: readonly string[];
}

export interface ShellUpdates {
  readonly version: string;
  readonly channel: UpdateChannel;
  readonly state: UpdateState;
  readonly unavailable?: string;
  readonly checkedAt?: string;
  readonly staged?: ShellStagedBuild;
}

export interface ShellServerBuild {
  readonly version: string | undefined;
  readonly build: string | undefined;
}

export interface ShellServerFound {
  readonly running?: ShellServerBuild;
  readonly unresponsive?: true;
}

export type ShellServerUpdate =
  | { readonly kind: "current" }
  | { readonly kind: "available" }
  | { readonly kind: "restarting" };

export interface ShellFontCatalog {
  readonly sans: readonly string[];
  readonly monospace: readonly string[];
}

/** A file by the folder it was opened in and its path there. */
export interface ShellOpenedFile {
  readonly folder: string;
  readonly path: string;
}

/** Unsaved text, as `UnsavedText` in renderer/editing/rejoin-text.ts tells of it. */
export interface ShellKeptText extends ShellOpenedFile {
  readonly text: string;
  /** The ID of the document, wherever its file goes. */
  readonly id?: string | undefined;
  readonly base?: string | undefined;
  readonly disk?: string | undefined;
  readonly held?: string | undefined;
  readonly server?: string | undefined;
  readonly kept?: string | undefined;
  /** The ID of the server whose file it is. */
  readonly store?: string | undefined;
}

/** Text kept on disk: a `ShellKeptText` as JSON. */
export interface ShellStoredText {
  readonly id: string;
  readonly stored: string;
}

/** Unsaved text whose file can't be opened any more. */
export interface ShellAsideText {
  readonly path: string;
  readonly text: string;
  readonly why: string;
}

export interface ShellBridge {
  readonly platform: string;
  pickFolder(defaultPath?: string): Promise<string | null>;
  pathForFile(file: File): string;
  openExternal(url: string): Promise<void>;
  revealInFolder(path: string): Promise<void>;
  /** Opens a file or folder the way one opened from Finder opens, in the app General names. */
  openPath(path: string): Promise<void>;
  setTheme(theme: ShellTheme): Promise<void>;
  newWindow(url?: string): Promise<void>;
  setWindowTitle(title: string): void;
  windowReady(): void;
  setUnsaved(unsaved: boolean): void;
  /** Asks for the unsaved text that the window alone has. */
  onKeptTextAsk(answer: () => readonly ShellKeptText[]): () => void;
  keptTexts(): Promise<readonly ShellStoredText[]>;
  dropKeptText(id: string): Promise<void>;
  /** Puts the text in a file and tells the owner. Resolves once it may go from where it was. */
  setAsideText(text: ShellAsideText): Promise<void>;
  setMenuState(state: ShellMenuState): void;
  onFullscreenChange(listener: (fullscreen: boolean) => void): () => void;
  onActiveChange(listener: (active: boolean) => void): () => void;
  getZoom(): Promise<number>;
  setZoom(factor: number): Promise<void>;
  resetZoom(): Promise<void>;
  onZoomChange(listener: (factor: number) => void): () => void;
  notify(input: ShellNotification): Promise<void>;
  onNotificationClick(listener: (chatId: string) => void): () => void;
  onMenuCommand(listener: (command: ShellMenuCommand) => void): () => void;
  onOpenFolder(listener: (folder: string, file?: string) => void): () => void;
  openSettings(page?: string): void;
  onSettingsOpen(listener: (page?: string) => void): () => void;
  onSettingsClose(listener: () => void): () => void;
  getAppInfo(): Promise<ShellAppInfo>;
  checkForUpdates(): Promise<ShellUpdateStatus>;
  getGeneralSettings(): Promise<ShellGeneralSettings>;
  setGeneralSettings(change: Partial<ShellGeneralSettings>): Promise<ShellGeneralSettings>;
  onGeneralSettingsChange(listener: (settings: ShellGeneralSettings) => void): () => void;
  getFrontend(): Promise<ShellFrontend | null>;
  setFrontend(frontend: ShellFrontend): Promise<void>;
  onFrontendChange(listener: (frontend: ShellFrontend) => void): () => void;
  getDefaultApp(): Promise<ShellDefaultApp>;
  makeDefaultApp(): Promise<ShellDefaultApp>;
  getUpdates(): Promise<ShellUpdates>;
  findUpdate(): Promise<void>;
  restartToUpdate(): Promise<void>;
  setUpdateChannel(channel: UpdateChannel): Promise<void>;
  onUpdatesChange(listener: (updates: ShellUpdates) => void): () => void;
  listFonts(): Promise<ShellFontCatalog>;
  getAccentColor(): Promise<string | null>;
  onAccentColorChange(listener: (color: string | null) => void): () => void;
  findServer(): Promise<ShellServerFound>;
  getServerUpdate(): Promise<ShellServerUpdate>;
  onServerUpdateChange(listener: (update: ShellServerUpdate) => void): () => void;
  restartServer(): Promise<void>;
  stopServer(): Promise<void>;
  startServer(): Promise<void>;
  restartOnboarding(): Promise<void>;
}

export const SHELL_CHANNELS = {
  pickFolder: "nyte-shell:pick-folder",
  openExternal: "nyte-shell:open-external",
  revealInFolder: "nyte-shell:reveal-in-folder",
  openPath: "nyte-shell:open-path",
  setTheme: "nyte-shell:set-theme",
  newWindow: "nyte-shell:new-window",
  setWindowTitle: "nyte-shell:set-window-title",
  windowReady: "nyte-shell:window-ready",
  setUnsaved: "nyte-shell:set-unsaved",
  onKeptTextAsk: "nyte-shell:kept-text-asked",
  keptTexts: "nyte-shell:kept-texts",
  dropKeptText: "nyte-shell:drop-kept-text",
  setAsideText: "nyte-shell:set-aside-text",
  setMenuState: "nyte-shell:set-menu-state",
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
  onSettingsOpen: "nyte-shell:settings-opened",
  onSettingsClose: "nyte-shell:settings-closed",
  getAppInfo: "nyte-shell:get-app-info",
  checkForUpdates: "nyte-shell:check-for-updates",
  getGeneralSettings: "nyte-shell:get-general-settings",
  setGeneralSettings: "nyte-shell:set-general-settings",
  onGeneralSettingsChange: "nyte-shell:general-settings-changed",
  getFrontend: "nyte-shell:get-frontend",
  setFrontend: "nyte-shell:set-frontend",
  onFrontendChange: "nyte-shell:frontend-changed",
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
  findServer: "nyte-shell:find-server",
  getServerUpdate: "nyte-shell:get-server-update",
  onServerUpdateChange: "nyte-shell:server-update-changed",
  restartServer: "nyte-shell:restart-server",
  stopServer: "nyte-shell:stop-server",
  startServer: "nyte-shell:start-server",
  restartOnboarding: "nyte-shell:restart-onboarding",
} as const satisfies Record<
  Exclude<keyof ShellBridge, "platform" | "pathForFile">,
  `nyte-shell:${string}`
>;

/** What a window answers `onKeptTextAsk` on. */
export const KEPT_TEXT_CHANNEL = "nyte-shell:kept-text";
