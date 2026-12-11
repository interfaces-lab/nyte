export type ShellTheme = "system" | "light" | "dark";

export type ShellMenuCommand =
  | "about"
  | "new-chat"
  | "new-tab"
  | "close-tab"
  | "reopen-tab"
  | "search"
  | "toggle-sidebar"
  | "focus-composer"
  | "zoom-in"
  | "zoom-out"
  | "zoom-reset";

export interface ShellContextMenuItem {
  readonly id: string;
  readonly label: string;
  readonly enabled?: boolean;
  readonly role?: "separator";
}

export interface ShellAppInfo {
  readonly name: string;
  readonly version: string;
  readonly electronVersion: string;
  readonly platform: string;
  readonly arch: string;
  readonly channel?: "stable" | "nightly";
}

export interface ShellBridge {
  readonly platform: string;
  pickFolder(defaultPath?: string): Promise<string | null>;
  pickFiles(options?: { readonly multiple?: boolean }): Promise<readonly string[]>;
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
  getTheme(): Promise<{ readonly preference: ShellTheme; readonly resolved: "light" | "dark" }>;
  setTheme(theme: ShellTheme): Promise<void>;
  onThemeChange(listener: (resolved: "light" | "dark") => void): () => void;
  windowReady(): void;
  onFullscreenChange(listener: (fullscreen: boolean) => void): () => void;
  onZoomChange(listener: (factor: number) => void): () => void;
  getAppInfo(): Promise<ShellAppInfo>;
  newWindow(url?: string): Promise<void>;
  closeWindow(): void;
  minimizeWindow(): void;
  toggleMaximizeWindow(): void;
  focusWindow(): void;
  setWindowTitle(title: string): void;
  startWindowDrag(): void;
  newTab(url?: string): Promise<void>;
  getZoom(): Promise<number>;
  setZoom(factor: number): Promise<void>;
  resetZoom(): Promise<void>;
  notify(input: {
    readonly title: string;
    readonly body?: string;
    readonly chatId?: string;
  }): Promise<void>;
  onMenuCommand(listener: (command: ShellMenuCommand) => void): () => void;
  checkForUpdates(): Promise<{
    readonly status: "idle" | "available" | "unavailable";
    readonly version?: string;
  }>;
  getLaunchAgentStatus(): Promise<{ readonly installed: boolean; readonly path: string }>;
}

declare global {
  interface Window {
    nyteShell?: ShellBridge;
  }
}

function darkMediaQuery(): MediaQueryList | undefined {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return undefined;
  }

  return window.matchMedia("(prefers-color-scheme: dark)");
}

function createBrowserFallback(): ShellBridge {
  let preference: ShellTheme = "system";
  let zoom = 1;
  const themeListeners = new Set<(resolved: "light" | "dark") => void>();
  const zoomListeners = new Set<(factor: number) => void>();

  const resolveTheme = (): "light" | "dark" => {
    if (preference === "dark" || preference === "light") return preference;

    return darkMediaQuery()?.matches === true ? "dark" : "light";
  };

  const emitTheme = (): void => {
    const resolved = resolveTheme();

    for (const listener of themeListeners) listener(resolved);
  };

  return {
    platform: "web",
    pickFolder: () => Promise.resolve(null),
    pickFiles: () => Promise.resolve([]),
    openExternal: (url) => {
      if (typeof window !== "undefined") window.open(url, "_blank", "noopener,noreferrer");

      return Promise.resolve();
    },
    revealInFolder: () => Promise.resolve(),
    openPath: () => Promise.resolve(),
    showContextMenu: () => Promise.resolve(null),
    readClipboardText: () =>
      typeof navigator !== "undefined" && navigator.clipboard !== undefined
        ? navigator.clipboard.readText().catch(() => "")
        : Promise.resolve(""),
    writeClipboardText: (text) =>
      typeof navigator !== "undefined" && navigator.clipboard !== undefined
        ? navigator.clipboard.writeText(text).catch(() => undefined)
        : Promise.resolve(),
    getTheme: () => Promise.resolve({ preference, resolved: resolveTheme() }),
    setTheme: (theme) => {
      preference = theme;
      emitTheme();

      return Promise.resolve();
    },
    onThemeChange: (listener) => {
      themeListeners.add(listener);
      const media = darkMediaQuery();
      const handleMediaChange = (): void => {
        if (preference === "system") listener(resolveTheme());
      };

      media?.addEventListener("change", handleMediaChange);

      return () => {
        themeListeners.delete(listener);
        media?.removeEventListener("change", handleMediaChange);
      };
    },
    windowReady: () => undefined,
    onFullscreenChange: () => () => undefined,
    onZoomChange: (listener) => {
      zoomListeners.add(listener);

      return () => zoomListeners.delete(listener);
    },
    getAppInfo: () =>
      Promise.resolve({
        name: "Nyte",
        version: "0.0.0",
        electronVersion: "",
        platform: "web",
        arch: "",
      }),
    newWindow: (url) => {
      if (typeof window !== "undefined") {
        window.open(url ?? window.location.href, "_blank", "noopener,noreferrer");
      }

      return Promise.resolve();
    },
    closeWindow: () => {
      if (typeof window !== "undefined") window.close();
    },
    minimizeWindow: () => undefined,
    toggleMaximizeWindow: () => undefined,
    focusWindow: () => {
      if (typeof window !== "undefined") window.focus();
    },
    setWindowTitle: (title) => {
      if (typeof document !== "undefined") document.title = title;
    },
    startWindowDrag: () => undefined,
    newTab: (url) => {
      if (typeof window !== "undefined") {
        window.open(url ?? window.location.href, "_blank", "noopener,noreferrer");
      }

      return Promise.resolve();
    },
    getZoom: () => Promise.resolve(zoom),
    setZoom: (factor) => {
      zoom = factor;
      for (const listener of zoomListeners) listener(factor);

      return Promise.resolve();
    },
    resetZoom: () => {
      zoom = 1;
      for (const listener of zoomListeners) listener(1);

      return Promise.resolve();
    },
    notify: (input) => {
      if (
        typeof window !== "undefined" &&
        "Notification" in window &&
        Notification.permission === "granted"
      ) {
        const notification = new Notification(input.title, { body: input.body });

        notification.addEventListener("click", () => window.focus());
      }

      return Promise.resolve();
    },
    onMenuCommand: () => () => undefined,
    checkForUpdates: () => Promise.resolve({ status: "unavailable" as const }),
    getLaunchAgentStatus: () => Promise.resolve({ installed: false, path: "" }),
  };
}

let browserFallback: ShellBridge | undefined;

export function getShellBridge(): ShellBridge {
  if (typeof window !== "undefined" && window.nyteShell !== undefined) {
    return window.nyteShell;
  }

  browserFallback ??= createBrowserFallback();

  return browserFallback;
}

// oxlint-disable-next-line nyte-code/no-is-helper-names -- Required public contract name for shell bridge consumers.
export function isDesktopShell(): boolean {
  return typeof window !== "undefined" && window.nyteShell !== undefined;
}
