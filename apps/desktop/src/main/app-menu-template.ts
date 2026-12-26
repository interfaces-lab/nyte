import type { MenuItemConstructorOptions } from "electron";
import type { ShellMenuCommand } from "../shared/bridge-contract.ts";
import { helpMenu, macAppMenu, settingsItem, updateItem } from "./standard-menus.ts";
import type { StandardMenuOptions } from "./standard-menus.ts";

export interface AppMenuOptions extends StandardMenuOptions {
  readonly dispatch: (command: ShellMenuCommand) => void;
  readonly newWindow: () => void;
  readonly installCli?: () => void;
}

export function applicationMenuTemplate(options: AppMenuOptions): MenuItemConstructorOptions[] {
  const macOS = (options.platform ?? process.platform) === "darwin";
  const item = (
    command: ShellMenuCommand,
    label: string,
    accelerator: string,
  ): MenuItemConstructorOptions => ({
    id: command,
    label,
    accelerator,
    click: () => options.dispatch(command),
  });

  const cliIcon = macOS ? options.createMenuSymbol?.("terminal") : undefined;
  const installCli: MenuItemConstructorOptions[] =
    options.installCli === undefined
      ? []
      : [
          {
            id: "install-cli",
            label: "Install Command-Line Tool",
            click: options.installCli,
            ...(cliIcon === undefined ? {} : { icon: cliIcon }),
          },
        ];

  const fileItems: MenuItemConstructorOptions[] = [
    { label: "New Window", accelerator: "Shift+CommandOrControl+N", click: options.newWindow },
    item("new-chat", "New Chat", "CommandOrControl+N"),
    item("open-folder", "Open Folder…", "CommandOrControl+O"),
    { type: "separator" },
    item("archive-chat", "Archive Chat", "Shift+CommandOrControl+A"),
    { type: "separator" },
    item("split-right", "Split Right", "CommandOrControl+D"),
    item("split-down", "Split Down", "Shift+CommandOrControl+D"),
    item("close-pane", "Close Pane", "CommandOrControl+W"),
  ];

  return [
    ...(macOS ? [macAppMenu(options, installCli)] : []),
    {
      label: "File",
      submenu: macOS
        ? [...fileItems, { role: "close", accelerator: "Shift+CommandOrControl+W" }]
        : [
            ...fileItems,
            { type: "separator" },
            updateItem(options),
            ...installCli,
            { type: "separator" },
            settingsItem(options),
            { role: "quit" },
          ],
    },
    { role: "editMenu" },
    {
      label: "View",
      submenu: [
        item("open-code", "Nyte Code", "Control+Shift+2"),
        { type: "separator" },
        item("toggle-sidebar", "Show Sidebar", "CommandOrControl+B"),
        item("search", "Search…", "CommandOrControl+K"),
        item("focus-composer", "Focus Composer", "CommandOrControl+L"),
        { type: "separator" },
        item("next-chat", "Next Chat", "Shift+CommandOrControl+]"),
        item("previous-chat", "Previous Chat", "Shift+CommandOrControl+["),
        item("next-needing-you", "Next Chat That Needs You", "Shift+CommandOrControl+J"),
        { type: "separator" },
        item("zoom-reset", "Actual Size", "CommandOrControl+0"),
        item("zoom-in", "Zoom In", "CommandOrControl+Plus"),
        item("zoom-out", "Zoom Out", "CommandOrControl+-"),
        { type: "separator" },
        { role: "reload" },
        { role: "forceReload" },
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    macOS
      ? {
          role: "windowMenu",
          submenu: [
            { role: "minimize" },
            { role: "zoom" },
            { type: "separator" },
            { role: "front" },
          ],
        }
      : {
          role: "windowMenu",
          submenu: [
            { role: "minimize" },
            { role: "close", accelerator: "Shift+CommandOrControl+W" },
          ],
        },
    helpMenu(options),
  ];
}
