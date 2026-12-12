import { join } from "node:path";
import { app, BrowserWindow, ipcMain, Menu, webContents } from "electron";
import type { IpcMainEvent, IpcMainInvokeEvent, MenuItem } from "electron";
import { BROWSER_CHANNELS } from "../../shared/browser-contract.ts";
import type { BrowserEvent } from "../../shared/browser-contract.ts";
import type { HostWindow } from "../../shared/browser-agent.ts";
import { BROWSER_CALL_INPUTS, browserFocus, browserShown } from "../../shared/browser-inputs.ts";
import { resolveBrowserShortcut } from "../../shared/browser-shortcuts.ts";
import { BrowserSurfaces } from "./browser.ts";
import { BrowserHistoryStore } from "./browser-history.ts";
import { BrowserShieldStore } from "./browser-shield.ts";
import { menuItemForKey, menuItemRepeats, performMenuRole } from "./browser-keys.ts";

export interface BrowserHost {
  readonly surfaces: BrowserSurfaces;
  /** Lets the window host page guests, and lets its pages go when it closes, crashes or reloads. */
  hostWindow(window: BrowserWindow): void;
  stop(): void;
}

/**
 * The integrated browser's main side, the old desktop's `BrowserSurfaces` wiring: the app windows
 * host every page as a `<webview>` guest, and this answers their renderers' browser calls.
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

    if (!windows.has(id)) throw new Error("Only a Nyte window can use the browser.");

    return id;
  };

  ipcMain.handle(BROWSER_CHANNELS.open, (event, input: unknown) =>
    surfaces.open(BROWSER_CALL_INPUTS.open.Parse(input), sender(event)),
  );
  ipcMain.handle(BROWSER_CHANNELS.navigate, (event, input: unknown) => {
    sender(event);
    surfaces.navigate(BROWSER_CALL_INPUTS.navigate.Parse(input));
  });
  ipcMain.handle(BROWSER_CHANNELS.menu, (event, input: unknown) =>
    surfaces.menu(BROWSER_CALL_INPUTS.menu.Parse(input), sender(event)),
  );
  ipcMain.handle(BROWSER_CHANNELS.perform, (event, input: unknown) =>
    surfaces.perform(BROWSER_CALL_INPUTS.perform.Parse(input), sender(event)),
  );
  ipcMain.handle(BROWSER_CHANNELS.find, (event, input: unknown) => {
    sender(event);

    return surfaces.find(BROWSER_CALL_INPUTS.find.Parse(input));
  });
  ipcMain.handle(BROWSER_CHANNELS.cancelDownload, (event, input: unknown) => {
    sender(event);
    surfaces.cancelDownload(BROWSER_CALL_INPUTS.cancelDownload.Parse(input));
  });
  ipcMain.handle(BROWSER_CHANNELS.login, (event, input: unknown) => {
    sender(event);
    surfaces.login(BROWSER_CALL_INPUTS.login.Parse(input));
  });
  ipcMain.handle(BROWSER_CHANNELS.history, (event, input: unknown) => {
    sender(event);

    return surfaces.history(BROWSER_CALL_INPUTS.history.Parse(input));
  });
  ipcMain.handle(BROWSER_CHANNELS.forgetHistory, (event, input: unknown) => {
    sender(event);

    return surfaces.forgetHistory(BROWSER_CALL_INPUTS.forgetHistory.Parse(input));
  });
  ipcMain.handle(BROWSER_CHANNELS.shield, (event, input: unknown) => {
    sender(event);

    return surfaces.shield(BROWSER_CALL_INPUTS.shield.Parse(input));
  });
  ipcMain.handle(BROWSER_CHANNELS.close, (event, input: unknown) =>
    surfaces.close(BROWSER_CALL_INPUTS.close.Parse(input), sender(event)),
  );
  ipcMain.handle(BROWSER_CHANNELS.design, (event, input: unknown) => {
    sender(event);
    surfaces.design(BROWSER_CALL_INPUTS.design.Parse(input));
  });
  ipcMain.handle(BROWSER_CHANNELS.guests, (event) => surfaces.guests(sender(event)));
  ipcMain.handle(BROWSER_CHANNELS.attach, (event, input: unknown) =>
    surfaces.attach(BROWSER_CALL_INPUTS.attach.Parse(input), sender(event)),
  );
  ipcMain.on(BROWSER_CHANNELS.setShown, (event, message: unknown) => {
    if (windows.has(event.sender.id) && browserShown.Check(message)) {
      surfaces.setShown(message, event.sender.id);
    }
  });
  ipcMain.on(BROWSER_CHANNELS.setFocus, (event, message: unknown) => {
    if (windows.has(event.sender.id) && browserFocus.Check(message)) {
      surfaces.setFocus(message, event.sender.id);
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
      window.webContents.on("did-navigate", ended);
      window.on("closed", () => {
        windows.delete(id);
        ended();
      });
    },
    stop() {
      for (const channel of [
        BROWSER_CHANNELS.open,
        BROWSER_CHANNELS.navigate,
        BROWSER_CHANNELS.menu,
        BROWSER_CHANNELS.perform,
        BROWSER_CHANNELS.close,
        BROWSER_CHANNELS.design,
        BROWSER_CHANNELS.find,
        BROWSER_CHANNELS.cancelDownload,
        BROWSER_CHANNELS.login,
        BROWSER_CHANNELS.history,
        BROWSER_CHANNELS.forgetHistory,
        BROWSER_CHANNELS.shield,
        BROWSER_CHANNELS.guests,
        BROWSER_CHANNELS.attach,
      ]) {
        ipcMain.removeHandler(channel);
      }
      ipcMain.removeAllListeners(BROWSER_CHANNELS.setShown);
      ipcMain.removeAllListeners(BROWSER_CHANNELS.setFocus);

      for (const contents of webContents.getAllWebContents()) {
        if (contents.getType() === "webview" && !contents.isDestroyed()) contents.close();
      }

      history.saveNow();
    },
  };
}
