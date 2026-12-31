import type { MenuItemConstructorOptions, NativeImage } from "electron";
import { DOCS_URL, FEEDBACK_URL } from "../shared/links.ts";

export interface StandardMenuOptions {
  readonly platform?: NodeJS.Platform;
  readonly name: string;
  readonly about: () => void;
  readonly checkForUpdates: () => void;
  readonly openSettings: (page?: string) => void;
  readonly openLink: (url: string) => void;
  readonly createMenuSymbol?: (name: string) => NativeImage | undefined;
  readonly frontend?: {
    readonly choose: () => void;
    readonly restore: () => void;
    readonly active: () => boolean;
  };
}

export const UPDATE_ITEM = "check-for-updates";

export const RESTORE_FRONTEND = "restore-frontend";

export function aboutItem({ name, about }: StandardMenuOptions): MenuItemConstructorOptions {
  return { label: `About ${name}`, click: about };
}

export function updateItem({ checkForUpdates }: StandardMenuOptions): MenuItemConstructorOptions {
  return { id: UPDATE_ITEM, label: "Check for Updates…", click: checkForUpdates };
}

export function settingsItem({ openSettings }: StandardMenuOptions): MenuItemConstructorOptions {
  return { label: "Settings…", accelerator: "CommandOrControl+,", click: () => openSettings() };
}

/** The menu macOS names after the app, the same over every window. */
export function macAppMenu(
  options: StandardMenuOptions,
  items: readonly MenuItemConstructorOptions[] = [],
): MenuItemConstructorOptions {
  const updateIcon = options.createMenuSymbol?.("arrow.down.circle");
  const quitIcon = options.createMenuSymbol?.("xmark.square");

  return {
    label: options.name,
    submenu: [
      aboutItem(options),
      { ...updateItem(options), ...(updateIcon === undefined ? {} : { icon: updateIcon }) },
      ...items,
      { type: "separator" },
      settingsItem(options),
      { type: "separator" },
      { role: "services" },
      { type: "separator" },
      { role: "hide" },
      { role: "hideOthers" },
      { role: "unhide" },
      { type: "separator" },
      { role: "quit", ...(quitIcon === undefined ? {} : { icon: quitIcon }) },
    ],
  };
}

/** Holds About and the update item too where there is no app menu. */
export function helpMenu(options: StandardMenuOptions): MenuItemConstructorOptions {
  const macOS = (options.platform ?? process.platform) === "darwin";
  const frontend = options.frontend;
  const choices: MenuItemConstructorOptions[] =
    frontend === undefined
      ? []
      : [
          { type: "separator" },
          {
            label: "Frontend",
            submenu: [
              { label: "Choose Build Folder…", click: frontend.choose },
              { label: "Development Server…", click: () => options.openSettings("frontend") },
              { id: RESTORE_FRONTEND, label: "Restore Default Frontend", click: frontend.restore },
            ],
          },
        ];

  return {
    role: "help",
    submenu: [
      { label: `${options.name} Help`, click: () => options.openLink(DOCS_URL) },
      { label: "Give Feedback", click: () => options.openLink(FEEDBACK_URL) },
      ...choices,
      ...(macOS ? [] : [{ type: "separator" } as const, updateItem(options), aboutItem(options)]),
    ],
  };
}
