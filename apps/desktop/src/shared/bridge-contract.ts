export type ShellTheme = "system" | "light" | "dark";

export type ShellResolvedTheme = "light" | "dark";

export interface ShellThemeState {
  readonly preference: ShellTheme;
  readonly resolved: ShellResolvedTheme;
}

export type ShellMenuCommand =
  | "about"
  | "new-chat"
  | "new-tab"
  | "close-tab"
  | "reopen-tab"
  | "toggle-sidebar"
  | "search"
  | "focus-composer"
  | "zoom-in"
  | "zoom-out"
  | "zoom-reset";

export interface ShellAppInfo {
  readonly name: string;
  readonly version: string;
  readonly os: string;
  readonly arch: string;
  readonly electron: string;
  readonly chrome: string;
}

export interface ShellContextMenuItem {
  readonly id: string;
  readonly label: string;
  readonly enabled?: boolean;
  readonly role?: "separator";
}

export interface ShellPickFilesOptions {
  readonly multiple?: boolean;
}

export interface ShellNotification {
  readonly title: string;
  readonly body?: string;
  readonly chatId?: string;
}

export interface ShellUpdateStatus {
  readonly status: "idle" | "available" | "unavailable";
  readonly version?: string;
}

export interface ShellLaunchAgentStatus {
  readonly installed: boolean;
  readonly path: string;
}

export interface ShellBridge {
  readonly platform: string;
  pickFolder(defaultPath?: string): Promise<string | null>;
  pickFiles(options?: ShellPickFilesOptions): Promise<readonly string[]>;
  openExternal(url: string): Promise<void>;
  revealInFolder(path: string): Promise<void>;
  openPath(path: string): Promise<void>;
  showContextMenu(
    items: readonly ShellContextMenuItem[],
    x?: number,
    y?: number,
  ): Promise<string | null>;
  readClipboardText(): Promise<string>;
  writeClipboardText(text: string): Promise<void>;
  getTheme(): Promise<ShellThemeState>;
  setTheme(theme: ShellTheme): Promise<void>;
  onThemeChange(listener: (resolved: ShellResolvedTheme) => void): () => void;
  newWindow(url?: string): Promise<void>;
  closeWindow(): void;
  minimizeWindow(): void;
  toggleMaximizeWindow(): void;
  focusWindow(): void;
  setWindowTitle(title: string): void;
  startWindowDrag(): void;
  windowReady(): void;
  onFullscreenChange(listener: (fullscreen: boolean) => void): () => void;
  newTab(url?: string): Promise<void>;
  getZoom(): Promise<number>;
  setZoom(factor: number): Promise<void>;
  resetZoom(): Promise<void>;
  onZoomChange(listener: (factor: number) => void): () => void;
  notify(input: ShellNotification): Promise<void>;
  onMenuCommand(listener: (command: ShellMenuCommand) => void): () => void;
  getAppInfo(): Promise<ShellAppInfo>;
  checkForUpdates(): Promise<ShellUpdateStatus>;
  getLaunchAgentStatus(): Promise<ShellLaunchAgentStatus>;
}

export const SHELL_CHANNELS = {
  pickFolder: "nyte-shell:pick-folder",
  pickFiles: "nyte-shell:pick-files",
  openExternal: "nyte-shell:open-external",
  revealInFolder: "nyte-shell:reveal-in-folder",
  openPath: "nyte-shell:open-path",
  showContextMenu: "nyte-shell:show-context-menu",
  readClipboardText: "nyte-shell:read-clipboard-text",
  writeClipboardText: "nyte-shell:write-clipboard-text",
  getTheme: "nyte-shell:get-theme",
  setTheme: "nyte-shell:set-theme",
  onThemeChange: "nyte-shell:theme-changed",
  newWindow: "nyte-shell:new-window",
  closeWindow: "nyte-shell:close-window",
  minimizeWindow: "nyte-shell:minimize-window",
  toggleMaximizeWindow: "nyte-shell:toggle-maximize-window",
  focusWindow: "nyte-shell:focus-window",
  setWindowTitle: "nyte-shell:set-window-title",
  startWindowDrag: "nyte-shell:start-window-drag",
  windowReady: "nyte-shell:window-ready",
  onFullscreenChange: "nyte-shell:fullscreen-changed",
  newTab: "nyte-shell:new-tab",
  getZoom: "nyte-shell:get-zoom",
  setZoom: "nyte-shell:set-zoom",
  resetZoom: "nyte-shell:reset-zoom",
  onZoomChange: "nyte-shell:zoom-changed",
  notify: "nyte-shell:notify",
  onMenuCommand: "nyte-shell:menu-command",
  getAppInfo: "nyte-shell:get-app-info",
  checkForUpdates: "nyte-shell:check-for-updates",
  getLaunchAgentStatus: "nyte-shell:get-launch-agent-status",
} as const satisfies Record<Exclude<keyof ShellBridge, "platform">, `nyte-shell:${string}`>;

export const OS_VERB_NAMES = [
  "platform",
  "pickFolder",
  "pickFiles",
  "openExternal",
  "revealInFolder",
  "openPath",
  "showContextMenu",
  "readClipboardText",
  "writeClipboardText",
  "getTheme",
  "setTheme",
  "onThemeChange",
  "newWindow",
  "closeWindow",
  "minimizeWindow",
  "toggleMaximizeWindow",
  "focusWindow",
  "setWindowTitle",
  "startWindowDrag",
  "windowReady",
  "onFullscreenChange",
  "newTab",
  "getZoom",
  "setZoom",
  "resetZoom",
  "onZoomChange",
  "notify",
  "onMenuCommand",
  "getAppInfo",
  "checkForUpdates",
  "getLaunchAgentStatus",
] as const satisfies readonly (keyof ShellBridge)[];

export function parseShellTheme(value: unknown): ShellTheme | undefined {
  if (value === "system" || value === "light" || value === "dark") return value;

  return undefined;
}

export function parseShellResolvedTheme(value: unknown): ShellResolvedTheme | undefined {
  if (value === "light" || value === "dark") return value;

  return undefined;
}

export function parseShellThemeState(value: unknown): ShellThemeState | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  if (!("preference" in value) || !("resolved" in value)) return undefined;
  const preference = parseShellTheme(value.preference);
  const resolved = parseShellResolvedTheme(value.resolved);

  if (preference === undefined || resolved === undefined) return undefined;

  return { preference, resolved };
}

export function parseShellMenuCommand(value: unknown): ShellMenuCommand | undefined {
  switch (value) {
    case "about":
    case "new-chat":
    case "new-tab":
    case "close-tab":
    case "reopen-tab":
    case "toggle-sidebar":
    case "search":
    case "focus-composer":
    case "zoom-in":
    case "zoom-out":
    case "zoom-reset":
      return value;
    default:
      return undefined;
  }
}

export function parseShellAppInfo(value: unknown): ShellAppInfo | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  if (
    !("name" in value) ||
    !("version" in value) ||
    !("os" in value) ||
    !("arch" in value) ||
    !("electron" in value) ||
    !("chrome" in value)
  ) {
    return undefined;
  }

  if (
    typeof value.name !== "string" ||
    typeof value.version !== "string" ||
    typeof value.os !== "string" ||
    typeof value.arch !== "string" ||
    typeof value.electron !== "string" ||
    typeof value.chrome !== "string"
  ) {
    return undefined;
  }

  return {
    name: value.name,
    version: value.version,
    os: value.os,
    arch: value.arch,
    electron: value.electron,
    chrome: value.chrome,
  };
}

export function parseShellUpdateStatus(value: unknown): ShellUpdateStatus | undefined {
  if (typeof value !== "object" || value === null || !("status" in value)) return undefined;
  const { status } = value;

  if (status !== "idle" && status !== "available" && status !== "unavailable") {
    return undefined;
  }

  const version =
    "version" in value && typeof value.version === "string" ? value.version : undefined;

  return {
    status,
    ...(version === undefined ? {} : { version }),
  };
}

export function parseShellLaunchAgentStatus(value: unknown): ShellLaunchAgentStatus | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  if (!("installed" in value) || !("path" in value)) return undefined;
  if (typeof value.installed !== "boolean" || typeof value.path !== "string") return undefined;

  return { installed: value.installed, path: value.path };
}
