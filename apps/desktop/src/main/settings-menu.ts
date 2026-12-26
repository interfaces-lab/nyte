import type { MenuItemConstructorOptions } from "electron";
import { helpMenu, macAppMenu, settingsItem } from "./standard-menus.ts";
import type { StandardMenuOptions } from "./standard-menus.ts";

export function settingsMenuTemplate(options: StandardMenuOptions): MenuItemConstructorOptions[] {
  const macOS = (options.platform ?? process.platform) === "darwin";
  const close: MenuItemConstructorOptions = {
    role: "close",
    label: "Close Window",
    accelerator: "CommandOrControl+W",
  };

  return [
    ...(macOS ? [macAppMenu(options)] : []),
    {
      label: "File",
      submenu: macOS
        ? [close]
        : [close, { type: "separator" }, settingsItem(options), { role: "quit" }],
    },
    { role: "editMenu" },
    {
      label: "View",
      submenu: [{ role: "reload" }, { role: "forceReload" }, { role: "toggleDevTools" }],
    },
    { role: "windowMenu", submenu: [{ role: "minimize" }, { role: "zoom" }] },
    helpMenu(options),
  ];
}
