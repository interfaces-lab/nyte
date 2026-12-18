import type { MenuItemConstructorOptions } from "electron";

export interface SettingsMenuOptions {
  readonly platform?: NodeJS.Platform;
  readonly name: string;
  readonly openSettings: () => void;
  readonly checkForUpdates: () => void;
}

/**
 * The menu bar while the Settings window is in front: no chat or editor commands, which would
 * reach a window behind it, and ⌘W closes the window itself.
 */
export function settingsMenuTemplate(options: SettingsMenuOptions): MenuItemConstructorOptions[] {
  const macOS = (options.platform ?? process.platform) === "darwin";
  const settings: MenuItemConstructorOptions = {
    label: "Settings…",
    accelerator: "CommandOrControl+,",
    click: options.openSettings,
  };
  const close: MenuItemConstructorOptions = {
    role: "close",
    label: "Close Window",
    accelerator: "CommandOrControl+W",
  };

  return [
    ...(macOS
      ? [
          {
            label: options.name,
            submenu: [
              { role: "about" },
              { label: "Check for Updates…", click: options.checkForUpdates },
              { type: "separator" },
              settings,
              { type: "separator" },
              { role: "services" },
              { type: "separator" },
              { role: "hide" },
              { role: "hideOthers" },
              { role: "unhide" },
              { type: "separator" },
              { role: "quit" },
            ],
          } satisfies MenuItemConstructorOptions,
        ]
      : []),
    {
      label: "File",
      submenu: macOS ? [close] : [close, { type: "separator" }, settings, { role: "quit" }],
    },
    { role: "editMenu" },
    {
      label: "View",
      submenu: [{ role: "reload" }, { role: "forceReload" }, { role: "toggleDevTools" }],
    },
    { role: "windowMenu", submenu: [{ role: "minimize" }, { role: "zoom" }] },
  ];
}
