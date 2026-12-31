import type { ShellBridge, ShellNotification } from "../../shared/bridge-contract.ts";

export type { ShellMenuCommand } from "../../shared/bridge-contract.ts";

declare global {
  interface Window {
    nyteShell?: ShellBridge;
  }
}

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
    openPath: () => Promise.reject(new Error("Only the Nyte app opens files.")),
    setTheme: () => Promise.resolve(),
    windowReady: () => undefined,
    setUnsaved: () => undefined,
    onKeptTextAsk: () => () => undefined,
    keptTexts: () => Promise.resolve([]),
    dropKeptText: () => Promise.resolve(),
    setAsideText: () => Promise.resolve(),
    setMenuState: () => undefined,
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
    onSettingsOpen: () => () => undefined,
    onSettingsClose: () => () => undefined,
    checkForUpdates: () => Promise.resolve({ status: "unavailable" as const }),
    getGeneralSettings: () => Promise.resolve({ openIn: "nyte", startWith: "nyte" }),
    setGeneralSettings: () => Promise.reject(new Error("Only the Nyte app keeps these settings.")),
    onGeneralSettingsChange: () => () => undefined,
    getFrontend: () => Promise.resolve(null),
    setFrontend: () => Promise.reject(new Error("Only the Nyte app can switch frontends.")),
    onFrontendChange: () => () => undefined,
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
    findServer: () => Promise.reject(new Error("Only the Nyte app runs the server.")),
    getServerUpdate: () => Promise.resolve({ kind: "current" }),
    onServerUpdateChange: () => () => undefined,
    restartServer: () => Promise.reject(new Error("Only the Nyte app runs the server.")),
    stopServer: () => Promise.reject(new Error("Only the Nyte app runs the server.")),
    startServer: () => Promise.reject(new Error("Only the Nyte app runs the server.")),
    restartOnboarding: () => Promise.reject(new Error("Onboarding runs in the Nyte app.")),
  };
}

/** Whether the files a window shows are on this machine, where the file manager can show them. */
export function canReveal(): boolean {
  return getShellBridge().platform !== "web" && (window.nyteHosts?.current ?? null) === null;
}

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
