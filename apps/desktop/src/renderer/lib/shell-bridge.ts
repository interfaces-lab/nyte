import type { ShellBridge, ShellNotification } from "../../shared/bridge-contract.ts";

export type { ShellMenuCommand } from "../../shared/bridge-contract.ts";

declare global {
  interface Window {
    nyteShell?: ShellBridge;
  }
}

/**
 * Shows a notification from a page in a browser while it isn't focused, when the browser allows
 * it. A click focuses the page and calls `onClick`.
 */
export function notifyInPage(input: ShellNotification, onClick?: () => void): void {
  if (document.hasFocus() || !("Notification" in window) || Notification.permission !== "granted") {
    return;
  }
  const notification = new Notification(input.title, { body: input.body, silent: input.silent });

  notification.addEventListener("click", () => {
    window.focus();
    onClick?.();
  });
}

function createBrowserFallback(): ShellBridge {
  let zoom = 1;
  const zoomListeners = new Set<(factor: number) => void>();

  return {
    platform: "web",
    pickFolder: () => Promise.resolve(null),
    pathForFile: () => "",
    openExternal: (url) => {
      window.open(url, "_blank", "noopener,noreferrer");

      return Promise.resolve();
    },
    revealInFolder: () => Promise.resolve(),
    setTheme: () => Promise.resolve(),
    windowReady: () => undefined,
    onFullscreenChange: () => () => undefined,
    onActiveChange: () => () => undefined,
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
    setWindowTitle: (title) => {
      document.title = title;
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
      notifyInPage(input);

      return Promise.resolve();
    },
    onNotificationClick: () => () => undefined,
    onMenuCommand: () => () => undefined,
    onOpenFolder: () => () => undefined,
    openSettings: (page) => {
      const url = new URL("/settings.html", window.location.href);

      if (page !== undefined) url.searchParams.set("page", page);
      window.open(url, "nyte-settings");
    },
    onSettingsPage: () => () => undefined,
    checkForUpdates: () => Promise.resolve({ status: "unavailable" as const }),
    getGeneralSettings: () => Promise.resolve({ openIn: "nyte", startWith: "nyte" }),
    setGeneralSettings: () => Promise.reject(new Error("Only the Nyte app keeps these settings.")),
    onGeneralSettingsChange: () => () => undefined,
    getDefaultApp: () => Promise.resolve({ kind: "unavailable" }),
    makeDefaultApp: () => Promise.resolve({ kind: "unavailable" }),
    getUpdates: () =>
      Promise.resolve({
        version: "0.0.0",
        channel: "stable",
        state: { kind: "idle" },
        unavailable: "Updates come with the Nyte app.",
      }),
    findUpdate: () => Promise.resolve(),
    restartToUpdate: () => Promise.resolve(),
    setUpdateChannel: () => Promise.reject(new Error("Only the Nyte app updates.")),
    onUpdatesChange: () => () => undefined,
    listFonts: () => Promise.resolve({ sans: [], monospace: [] }),
    getAccentColor: () => Promise.resolve(null),
    onAccentColorChange: () => () => undefined,
    writeClipboardText: (text) => navigator.clipboard.writeText(text),
    getServerDrift: () => Promise.reject(new Error("Only the Nyte app runs the server.")),
    restartServer: () => Promise.reject(new Error("Only the Nyte app runs the server.")),
    stopServer: () => Promise.reject(new Error("Only the Nyte app runs the server.")),
    startServer: () => Promise.reject(new Error("Only the Nyte app runs the server.")),
  };
}

/** What a menu calls showing a file in the system's file manager, on `platform`. */
export function revealLabel(platform: string): string {
  if (platform === "darwin") return "Reveal in Finder";

  return platform === "win32" ? "Reveal in File Explorer" : "Open Containing Folder";
}

let browserFallback: ShellBridge | undefined;

export function getShellBridge(): ShellBridge {
  if (typeof window !== "undefined" && window.nyteShell !== undefined) {
    return window.nyteShell;
  }

  browserFallback ??= createBrowserFallback();

  return browserFallback;
}
