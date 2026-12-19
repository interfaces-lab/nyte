import type { MenuItemConstructorOptions } from "electron";

/** What {@link settingsMenuTemplate} needs. */
export interface SettingsMenuOptions {
  /** The platform to build for. Defaults to the one the app runs on. */
  readonly platform?: NodeJS.Platform;
  /** The app's name, which titles the macOS app menu. */
  readonly name: string;
  /** Opens or focuses the Settings window. */
  readonly openSettings: () => void;
  /** Checks for an app update. */
  readonly checkForUpdates: () => void;
}

/**
 * Builds the menu bar for while the Settings window is in front. It has no chat or editor
 * commands, which would reach a window behind it, and ⌘W closes the Settings window itself.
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
