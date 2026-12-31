import { ipcMain, Menu } from "electron";
import type { MenuItem, WebContents } from "electron";
import { SHELL_CHANNELS, WINDOW_COMMANDS } from "../shared/bridge-contract.ts";
import type { ShellMenuState } from "../shared/bridge-contract.ts";
import type { AppMenuOptions } from "./app-menu-template.ts";
import { buildApplicationMenu } from "./app-menu.ts";
import { codeMenuTemplate } from "./code-menu.ts";
import type { CodeMenuOptions } from "./code-menu.ts";
import type { CodeWindows } from "./code-windows.ts";
import type { FrontOrder } from "./front-order.ts";
import { settingsMenuTemplate } from "./settings-menu.ts";
import { RESTORE_FRONTEND, UPDATE_ITEM } from "./standard-menus.ts";
import type { StandardMenuOptions } from "./standard-menus.ts";
import { ignoreUntrusted } from "./trusted-sender.ts";
import type { WarmSettings } from "./warm-settings.ts";

export interface WindowMenusOptions extends StandardMenuOptions {
  readonly app: Pick<AppMenuOptions, "dispatch" | "newWindow" | "installCli">;
  readonly code: Pick<CodeMenuOptions, "openNyte" | "zoom">;
  readonly codeWindows: Pick<CodeWindows, "has" | "command" | "newWindow">;
  readonly settingsWindow: Pick<WarmSettings, "has" | "openWindows">;
  readonly windowsInFront: Pick<FrontOrder, "front">;
}

export interface WindowMenus {
  /** The update item of each menu, which all say how far an update is. */
  readonly updateItems: readonly MenuItem[];
  /** After a window took the focus, closed or hid. */
  refresh(): void;
}

function listItems(menu: Menu): MenuItem[] {
  return menu.items.flatMap((item) => [item, ...(item.submenu ? listItems(item.submenu) : [])]);
}

/** Keeps the menu bar on the window in front: its menu, and what its commands can do there now. */
export function startWindowMenus(options: WindowMenusOptions): WindowMenus {
  const { codeWindows, settingsWindow } = options;
  const states = new WeakMap<WebContents, ShellMenuState>();
  const menus = {
    app: buildApplicationMenu({ ...options, ...options.app }),
    code: Menu.buildFromTemplate(
      codeMenuTemplate({
        ...options,
        ...options.code,
        command: (command) => codeWindows.command(command),
        newWindow: () => codeWindows.newWindow(),
      }),
    ),
    settings: Menu.buildFromTemplate(settingsMenuTemplate(options)),
  };
  const items = Object.values(menus).flatMap(listItems);
  const commands = items
    .filter((item) => item.id && item.id !== UPDATE_ITEM)
    .map((item) => ({ item, built: item.label }));

  const refresh = (): void => {
    const window = options.windowsInFront.front(settingsWindow.openWindows());
    const state =
      window === undefined ? { off: WINDOW_COMMANDS, names: {} } : states.get(window.webContents);
    const menu =
      window !== undefined && codeWindows.has(window)
        ? menus.code
        : window !== undefined && settingsWindow.has(window)
          ? menus.settings
          : menus.app;

    for (const { item, built } of commands) {
      if (item.id === RESTORE_FRONTEND) {
        item.enabled = options.frontend?.active() === true;
        continue;
      }
      item.label = state?.names[item.id] ?? built;
      item.enabled = state?.off.includes(item.id) !== true;
    }
    if (Menu.getApplicationMenu() !== menu) Menu.setApplicationMenu(menu);
  };

  ipcMain.on(
    SHELL_CHANNELS.setMenuState,
    ignoreUntrusted((event, state: ShellMenuState) => {
      states.set(event.sender, state);
      refresh();
    }),
  );
  refresh();

  return { updateItems: items.filter((item) => item.id === UPDATE_ITEM), refresh };
}
