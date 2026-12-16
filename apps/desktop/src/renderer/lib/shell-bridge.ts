import type { ShellBridge } from "../../shared/bridge-contract.ts";

export type { ShellMenuCommand } from "../../shared/bridge-contract.ts";

declare global {
  interface Window {
    nyteShell?: ShellBridge;
  }
}

function createBrowserFallback(): ShellBridge {
  let zoom = 1;
  const zoomListeners = new Set<(factor: number) => void>();
  const notificationClickListeners = new Set<(chatId: string) => void>();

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
