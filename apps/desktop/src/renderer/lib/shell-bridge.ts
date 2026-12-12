import type { ShellBridge, ShellTheme } from "../../shared/bridge-contract.ts";

export type { ShellMenuCommand } from "../../shared/bridge-contract.ts";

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
        os: "web",
        arch: "",
        electron: "",
        chrome: "",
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
