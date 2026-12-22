import { dialog } from "electron";
import type { IpcMainEvent, WebContents } from "electron";
import { webUrl } from "../../shared/browser-contract.ts";
import type { BrowserKey } from "../../shared/browser-contract.ts";
import { BROWSER_PAGE_KEY_CHANNEL } from "../../shared/browser-page.ts";
import {
  MODIFIER_KEYS,
  NET_ERROR_ABORTED,
  crashRetryDelay,
  onLocalNetwork,
  rememberPressedKey,
  takePressedKey,
} from "./browser-policy.ts";
import { wireDesign } from "./browser-design.ts";
import { applyEmulation, emulates } from "./browser-emulation.ts";
import { followsTabPolicy } from "./browser-surface.ts";
import { wireDialogs } from "./page-dialogs.ts";
import type { Surface, SurfaceRegistry } from "./browser-surface.ts";
import { browserKey } from "../../shared/browser-inputs.ts";

const CONSOLE_LINES = 500;

export function guardGuest(contents: WebContents): void {
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-navigate", (event, url) => {
    if (webUrl(url) === undefined) event.preventDefault();
  });
}

function wirePopups(registry: SurfaceRegistry, surface: Surface, contents: WebContents): void {
  contents.setWindowOpenHandler(({ url, disposition }) => {
    const target = webUrl(url);

    if (target === undefined) return { action: "deny" };

    const held = followsTabPolicy(surface);
    const wantsTab = disposition === "foreground-tab" || disposition === "background-tab";

    if (wantsTab && held) {
      registry.notify(surface, {
        kind: "browser_open_tab",
        surface: surface.id,
        url: target,
        background: disposition === "background-tab",
      });

      return { action: "deny" };
    }

    if (disposition === "new-window" && held && surface.popup === undefined) {
      const parent = surface.host?.window;

      return {
        action: "allow",
        overrideBrowserWindowOptions: {
          parent: parent !== undefined && !parent.isDestroyed() ? parent : undefined,
          width: 520,
          height: 680,
          autoHideMenuBar: true,
          webPreferences: {
            session: surface.guestSession.session,
            sandbox: true,
            contextIsolation: true,
            nodeIntegration: false,
            nodeIntegrationInSubFrames: false,
            webSecurity: true,
            webviewTag: false,
            devTools: false,
          },
        },
      };
    }

    registry.load(surface, target);

    return { action: "deny" };
  });
  contents.on("did-create-window", (popup) => {
    surface.popup = popup;
    guardGuest(popup.webContents);
    popup.webContents.on("will-prevent-unload", (event) => event.preventDefault());
    popup.once("closed", () => {
      if (surface.popup === popup) surface.popup = undefined;
    });
  });
}

async function watchPauses(contents: WebContents): Promise<void> {
  if (!contents.debugger.isAttached()) contents.debugger.attach("1.3");
  await contents.debugger.sendCommand("Debugger.enable");
  await contents.debugger.sendCommand("Debugger.setBreakpointsActive", { active: false });
}

function wireTrust(registry: SurfaceRegistry, surface: Surface, contents: WebContents): void {
  contents.on("login", (event, _details, authInfo, callback) => {
    if (authInfo.isProxy || !followsTabPolicy(surface)) return;
    event.preventDefault();
    surface.login?.();
    surface.login = callback;
    registry.notify(surface, {
      kind: "browser_login_requested",
      surface: surface.id,
      host: authInfo.host,
      realm: authInfo.realm,
    });
  });
  contents.on("certificate-error", (event, url, _error, _certificate, callback, isMainFrame) => {
    const parsed = URL.parse(url);

    if (parsed === null) {
      callback(false);

      return;
    }

    if (surface.guestSession.trustedCertificateHosts.has(parsed.host)) {
      event.preventDefault();
      callback(true);

      return;
    }

    if (isMainFrame && onLocalNetwork(parsed.hostname)) surface.untrustedHost = parsed.host;
    callback(false);
  });
}

function wireKeys(registry: SurfaceRegistry, surface: Surface, contents: WebContents): void {
  const forwardFrom =
    (source: WebContents, user: (key: BrowserKey) => boolean) =>
    (_event: IpcMainEvent, key: unknown): void => {
      if (browserKey.Check(key) && user(key)) {
        registry.forwardKey(surface, source, key);
      }
    };

  contents.ipc.on(
    BROWSER_PAGE_KEY_CHANNEL,
    forwardFrom(contents, (key) => takePressedKey(surface.pressed, key)),
  );
  contents.on("devtools-opened", () => {
    const devtools = contents.devToolsWebContents;

    if (devtools !== null) {
      devtools.ipc.removeAllListeners(BROWSER_PAGE_KEY_CHANNEL).on(
        BROWSER_PAGE_KEY_CHANNEL,
        forwardFrom(devtools, () => true),
      );
    }
    void watchPauses(contents).catch(() => undefined);
  });
  contents.on("devtools-closed", () => {
    surface.paused = false;

    if (!contents.isDestroyed() && contents.debugger.isAttached()) {
      void contents.debugger.sendCommand("Debugger.disable").catch(() => undefined);
    }
  });
  contents.debugger.on("message", (_event, method) => {
    if (method === "Debugger.paused") surface.paused = true;

    if (method === "Debugger.resumed") surface.paused = false;
  });
  contents.debugger.on("detach", () => {
    surface.paused = false;

    if (!contents.isDestroyed() && emulates(surface.emulation)) {
      void applyEmulation(contents, surface.emulation).catch(() => undefined);
    }
  });
  contents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown") return;

    const key: BrowserKey = {
      key: input.key,
      code: input.code,
      ctrlKey: input.control,
      shiftKey: input.shift,
      altKey: input.alt,
      metaKey: input.meta,
      repeat: input.isAutoRepeat,
    };

    if (surface.visible && !contents.isCrashed() && !surface.paused) {
      rememberPressedKey(surface.pressed, key);

      return;
    }

    if (!(input.control || input.alt || input.meta) && !/^F\d+$/.test(input.key)) return;

    if (MODIFIER_KEYS.has(input.key)) return;
    event.preventDefault();
    registry.forwardKey(surface, contents, key);
  });
  contents.on("found-in-page", (_event, result) => {
    const pending = surface.find;

    if (pending === undefined || pending.request !== result.requestId || !result.finalUpdate) {
      return;
    }
    surface.find = undefined;
    pending.resolve({ active: result.activeMatchOrdinal, total: result.matches });
  });
}

export function leaveFullscreen(surface: Surface): void {
  const window = surface.host?.window;

  if (surface.windowWasWindowed && window !== undefined && !window.isDestroyed()) {
    window.setFullScreen(false);
  }
  surface.fullscreen = false;
  surface.windowWasWindowed = false;
}

function wireFullscreen(registry: SurfaceRegistry, surface: Surface, contents: WebContents): void {
  contents.on("enter-html-full-screen", () => {
    const window = surface.host?.window;

    if (window === undefined || window.isDestroyed()) return;
    surface.fullscreen = true;

    if (!window.isFullScreen()) {
      surface.windowWasWindowed = true;
      window.setFullScreen(true);
    }

    registry.publish(surface);
  });
  contents.on("leave-html-full-screen", () => {
    leaveFullscreen(surface);
    registry.publish(surface);
  });
}

function wireNavigation(registry: SurfaceRegistry, surface: Surface, contents: WebContents): void {
  contents.on("did-start-navigation", (details) => {
    if (!details.isMainFrame) return;
    surface.leave = undefined;
    surface.leaving = false;

    if (details.isSameDocument) return;
    surface.blocked = 0;
    surface.findText = "";
    surface.untrustedHost = undefined;
    surface.login?.();
    surface.login = undefined;

    if (surface.deniedPermissions.size > 0) surface.deniedPermissions.clear();
  });
  contents.on("did-start-loading", () => {
    surface.error = undefined;
    registry.publish(surface);
  });
  contents.on("did-stop-loading", () => {
    registry.publish(surface);
    registry.reclaimIdle();
  });
  contents.on("did-navigate", (_event, url) => {
    surface.address = url;

    if (contents.navigationHistory.getEntryAtIndex(0)?.url === "about:blank") {
      contents.navigationHistory.clear();
    }
    registry.remember(surface, url);
    registry.publish(surface);
  });
  contents.on("dom-ready", () => {
    const styles = registry.blockedStyles(contents.getURL());

    if (styles !== "") {
      void contents.insertCSS(styles, { cssOrigin: "user" }).catch(() => undefined);
    }
    registry.publish(surface);
  });
  contents.on("did-navigate-in-page", (_event, url, isMainFrame) => {
    if (!isMainFrame) return;
    surface.address = url;
    const previous = surface.visited?.split("#", 1)[0];

    if (previous !== url.split("#", 1)[0]) registry.remember(surface, url);
    registry.publish(surface);
  });
  contents.on("page-title-updated", (_event, title, explicitSet) => {
    const page = webUrl(contents.getURL());

    if (explicitSet && page !== undefined && !surface.destroyed && followsTabPolicy(surface)) {
      void registry.dependencies.history.retitle(surface.owner, { url: page, title });
    }

    registry.publish(surface);
  });
}

function wireFailures(registry: SurfaceRegistry, surface: Surface, contents: WebContents): void {
  contents.on(
    "did-fail-load",
    (_event, errorCode, errorDescription, _validatedURL, isMainFrame) => {
      if (!isMainFrame || errorCode === NET_ERROR_ABORTED) return;
      surface.error =
        surface.untrustedHost === undefined
          ? { code: errorCode, description: errorDescription }
          : {
              code: errorCode,
              description: errorDescription,
              untrustedHost: surface.untrustedHost,
            };
      registry.publish(surface);
    },
  );
  contents.on("render-process-gone", (_event, details) => {
    const now = Date.now();
    surface.crashes.push(now);
    const delay = crashRetryDelay(surface.crashes, now);

    surface.error = {
      code: 0,
      description:
        delay === undefined
          ? `The page stopped (${details.reason})`
          : `The page stopped (${details.reason}). Reloading…`,
    };
    registry.publish(surface);

    if (delay === undefined) return;

    setTimeout(() => {
      if (surface.destroyed || surface.guest !== contents || contents.isDestroyed()) return;
      surface.error = undefined;
      contents.reload();
    }, delay);
  });
}

function wireUnload(registry: SurfaceRegistry, surface: Surface, contents: WebContents): void {
  contents.on("will-prevent-unload", (event) => {
    const { leave, leaving } = surface;
    const window = surface.host?.window;

    surface.leave = undefined;
    surface.leaving = false;

    if (surface.shared !== undefined && surface.operations > 0 && !leaving) {
      surface.stayed = true;

      return;
    }

    if (
      leaving ||
      leave === undefined ||
      surface.operations > 0 ||
      !surface.visible ||
      window === undefined ||
      window.isDestroyed()
    ) {
      event.preventDefault();

      return;
    }

    void dialog
      .showMessageBox(window, {
        type: "question",
        message: "Leave this page?",
        detail: "Changes you made on it may not be saved.",
        buttons: ["Stay", "Leave Page"],
        defaultId: 1,
        cancelId: 0,
        noLink: true,
      })
      .then(({ response }) => {
        if (surface.destroyed || surface.guest !== contents || contents.isDestroyed()) return;

        if (response === 1) {
          surface.leaving = true;
          leave();
        } else {
          registry.publish(surface);
        }
      });
  });
}

export function wireSurface(
  registry: SurfaceRegistry,
  surface: Surface,
  contents: WebContents,
): void {
  wirePopups(registry, surface, contents);
  wireTrust(registry, surface, contents);
  wireKeys(registry, surface, contents);
  wireDesign(registry, surface, contents);
  wireDialogs(surface, contents);
  wireUnload(registry, surface, contents);
  wireFullscreen(registry, surface, contents);
  wireNavigation(registry, surface, contents);
  wireFailures(registry, surface, contents);
  contents.on("console-message", ({ level, message }) => {
    surface.consoleLines.push(`[${level}] ${message}`);
    surface.consoleLines.splice(0, surface.consoleLines.length - CONSOLE_LINES);
  });
}
