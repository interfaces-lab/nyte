import { join } from "node:path";
import { app, BrowserWindow, ipcMain, Menu, webContents } from "electron";
import type { IpcMainEvent, IpcMainInvokeEvent, MenuItem } from "electron";
import { BROWSER_CHANNELS } from "../../shared/browser-contract.ts";
import type { BrowserEvent } from "../../shared/browser-contract.ts";
import type { HostWindow } from "../../shared/browser-agent.ts";
import { BROWSER_CALL_INPUTS, browserShown } from "../../shared/browser-inputs.ts";
import { resolveBrowserShortcut } from "../../shared/browser-shortcuts.ts";
import { BrowserSurfaces, readOwner } from "./browser.ts";
import { BrowserHistoryStore } from "./browser-history.ts";
import { BrowserShieldStore } from "./browser-shield.ts";
import { trustedSender } from "../trusted-sender.ts";
import { menuItemForKey, menuItemRepeats, performMenuRole } from "./browser-keys.ts";

/** The integrated browser's main-process side, as {@link startBrowserHost} returns it. */
export interface BrowserHost {
  /** Every page the app windows host, Browser tabs and agent pages alike. */
  readonly surfaces: BrowserSurfaces;
  /**
   * Lets the window host page guests and use the browser's IPC calls. Its pages are released when
   * it closes or crashes. A reload keeps them for the renderer that loads next.
   */
  hostWindow(window: BrowserWindow): void;
  /**
   * Removes the IPC handlers, closes every guest, takes the handlers off the shared session and
   * saves the history.
   */
  stop(): void;
}

/**
 * Starts the integrated browser's main-process side. The app windows host every page as a
 * `<webview>` guest, and this answers their renderers' browser calls. It refuses a call unless it
 * comes from the main frame of a window passed to {@link BrowserHost.hostWindow}.
 */
export function startBrowserHost(): BrowserHost {
  const windows = new Map<HostWindow, BrowserWindow>();

  const appWindow = (id: HostWindow | undefined): BrowserWindow | undefined => {
    const window = id === undefined ? undefined : windows.get(id);

    if (window !== undefined && !window.isDestroyed()) return window;

    const focused = BrowserWindow.getFocusedWindow();

    if (focused !== null && windows.has(focused.webContents.id)) return focused;

    return [...windows.values()].findLast((candidate) => !candidate.isDestroyed());
  };

  const send = (window: BrowserWindow, event: BrowserEvent): void => {
    if (!window.isDestroyed()) window.webContents.send(BROWSER_CHANNELS.onEvent, event);
  };

  const history = new BrowserHistoryStore(join(app.getPath("userData"), "browser-history.json"));

  const surfaces: BrowserSurfaces = new BrowserSurfaces({
    history,
    shield: new BrowserShieldStore(join(app.getPath("userData"), "browser-shield.json")),
    filterListPath: app.isPackaged
      ? join(process.resourcesPath, "adblock.bin")
      : join(app.getAppPath(), "resources", "adblock.generated.bin"),
    window: (id) => appWindow(id),
    emit: (event, id) => {
      if (id === undefined) {
        for (const window of windows.values()) send(window, event);

        return;
      }

      const window = windows.get(id);

      if (window !== undefined) send(window, event);
    },
    pagePreload: join(import.meta.dirname, "../preload/browser-page.cjs"),
    forwardKey: ({ surface, window: id, contents, key }) => {
      const window = windows.get(id);

      if (window === undefined || window.isDestroyed()) return;
      const mac = process.platform === "darwin";

      if (resolveBrowserShortcut(key, mac, "page") !== undefined) {
        send(window, { kind: "browser_key", surface, key });

        return;
      }

      const menu = Menu.getApplicationMenu();
      const item: MenuItem | undefined = menu === null ? undefined : menuItemForKey(menu, key, mac);

      if (item === undefined) {
        send(window, { kind: "browser_key", surface, key });

        return;
      }

      if (key.repeat && !menuItemRepeats(item)) return;

      const performed = performMenuRole(item.role ?? "", {
        app,
        window,
        contents,
        sendAction: (action) => Menu.sendActionToFirstResponder(action),
      });

      if (!performed) item.click(undefined, window, window.webContents);
    },
  });

  const sender = (event: IpcMainEvent | IpcMainInvokeEvent): HostWindow => {
    const id = event.sender.id;

    if (!windows.has(id) || !trustedSender(event)) {
      throw new Error("Only a Nyte window can use the browser.");
    }

    return id;
  };

  const handled: string[] = [];
  const handle = <Input>(
    name: keyof typeof BROWSER_CALL_INPUTS,
    validator: { Parse(input: unknown): Input },
    call: (input: Input, window: HostWindow) => unknown,
  ): void => {
    handled.push(BROWSER_CHANNELS[name]);
    ipcMain.handle(BROWSER_CHANNELS[name], (event, input: unknown) => {
      const window = sender(event);

      return call(validator.Parse(input), window);
    });
  };
  const inputs = BROWSER_CALL_INPUTS;

  handle("open", inputs.open, (input, window) => surfaces.open(input, window));
  handle("navigate", inputs.navigate, (input) => surfaces.navigate(input));
  handle("menu", inputs.menu, (input, window) => surfaces.menu(input, window));
  handle("perform", inputs.perform, (input, window) => surfaces.perform(input, window));
  handle("share", inputs.share, (input) => surfaces.share(input));
  handle("emulate", inputs.emulate, (input) => surfaces.emulate(input));
  handle("excerpt", inputs.excerpt, (input) => surfaces.excerpt(input));
  handle("find", inputs.find, (input) => surfaces.find(input));
  handle("cancelDownload", inputs.cancelDownload, (input) => surfaces.cancelDownload(input));
  handle("login", inputs.login, (input) => surfaces.login(input));
  handle("history", inputs.history, ({ owner }) => history.entries(readOwner(owner)));
  handle("forgetHistory", inputs.forgetHistory, ({ owner, url }) =>
    history.remove(readOwner(owner), url),
  );
  handle("shield", inputs.shield, (input) => surfaces.shield(input));
  handle("close", inputs.close, (input, window) => surfaces.close(input, window));
  handle("design", inputs.design, (input) => surfaces.design(input));
  handle("attach", inputs.attach, (input, window) => surfaces.attach(input, window));
  handled.push(BROWSER_CHANNELS.guests);
  ipcMain.handle(BROWSER_CHANNELS.guests, (event) => surfaces.guests(sender(event)));
  ipcMain.on(BROWSER_CHANNELS.setShown, (event, message: unknown) => {
    if (windows.has(event.sender.id) && trustedSender(event) && browserShown.Check(message)) {
      surfaces.setShown(message, event.sender.id);
    }
  });
  ipcMain.on(BROWSER_CHANNELS.focusWindow, (event) => {
    const window = trustedSender(event) ? windows.get(event.sender.id) : undefined;

    if (window !== undefined && !window.isDestroyed() && !window.webContents.isFocused()) {
      window.webContents.focus();
    }
  });

  return {
    surfaces,
    hostWindow(window) {
      const id = window.webContents.id;

      windows.set(id, window);
      surfaces.hostGuests(window);

      const ended = (): void => surfaces.releaseWindow(id);

      window.webContents.on("render-process-gone", ended);
      window.webContents.on("did-navigate", () => surfaces.reloadWindow(id));
      window.on("closed", () => {
        windows.delete(id);
        ended();
      });
    },
    stop() {
      for (const channel of handled) ipcMain.removeHandler(channel);
      ipcMain.removeAllListeners(BROWSER_CHANNELS.setShown);
      ipcMain.removeAllListeners(BROWSER_CHANNELS.focusWindow);

      for (const contents of webContents.getAllWebContents()) {
        if (contents.getType() === "webview" && !contents.isDestroyed()) contents.close();
      }

      surfaces.stop();
      history.saveNow();
    },
  };
}
