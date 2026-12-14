import type { ShellBridge, ShellTheme } from "../../shared/bridge-contract.ts";

export type { ShellMenuCommand } from "../../shared/bridge-contract.ts";

declare global {
  interface Window {
    nyteShell?: ShellBridge;
  }
}

function createBrowserFallback(): ShellBridge {
  let preference: ShellTheme = "system";
  let zoom = 1;
  const themeListeners = new Set<(resolved: "light" | "dark") => void>();
  const zoomListeners = new Set<(factor: number) => void>();
  const notificationClickListeners = new Set<(chatId: string) => void>();

  const resolveTheme = (): "light" | "dark" => {
    if (preference === "dark" || preference === "light") return preference;

    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  };

  const emitTheme = (): void => {
    const resolved = resolveTheme();

    for (const listener of themeListeners) listener(resolved);
  };

  return {
    platform: "web",
    pickFolder: () => Promise.resolve(null),
    pickFiles: () => Promise.resolve([]),
    pathForFile: () => "",
    openExternal: (url) => {
      window.open(url, "_blank", "noopener,noreferrer");

      return Promise.resolve();
    },
    revealInFolder: () => Promise.resolve(),
    openPath: () => Promise.resolve(),
    showContextMenu: () => Promise.resolve(null),
    readClipboardText: () =>
      navigator.clipboard !== undefined
        ? navigator.clipboard.readText().catch(() => "")
        : Promise.resolve(""),
    writeClipboardText: (text) =>
      navigator.clipboard !== undefined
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
      const media = window.matchMedia("(prefers-color-scheme: dark)");
      const handleMediaChange = (): void => {
        if (preference === "system") listener(resolveTheme());
      };

      media.addEventListener("change", handleMediaChange);

      return () => {
        themeListeners.delete(listener);
        media.removeEventListener("change", handleMediaChange);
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
      window.open(url ?? window.location.href, "_blank", "noopener,noreferrer");

      return Promise.resolve();
    },
    closeWindow: () => window.close(),
    minimizeWindow: () => undefined,
    toggleMaximizeWindow: () => undefined,
    focusWindow: () => window.focus(),
    setWindowTitle: (title) => {
      document.title = title;
    },
    startWindowDrag: () => undefined,
    newTab: (url) => {
      window.open(url ?? window.location.href, "_blank", "noopener,noreferrer");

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
        !document.hasFocus() &&
        "Notification" in window &&
        Notification.permission === "granted"
      ) {
        const notification = new Notification(input.title, {
          body: input.body,
          silent: input.silent,
        });

        notification.addEventListener("click", () => {
          window.focus();
          if (input.chatId !== undefined) {
            for (const listener of notificationClickListeners) listener(input.chatId);
          }
        });
      }

      return Promise.resolve();
    },
    onNotificationClick: (listener) => {
      notificationClickListeners.add(listener);

      return () => notificationClickListeners.delete(listener);
    },
    onMenuCommand: () => () => undefined,
    onOpenFolder: () => () => undefined,
    checkForUpdates: () => Promise.resolve({ status: "unavailable" as const }),
    getLaunchAgentStatus: () => Promise.resolve({ installed: false, path: "" }),
    listFonts: () => Promise.resolve({ sans: [], monospace: [] }),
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
