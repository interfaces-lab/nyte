import type { MenuItemConstructorOptions } from "electron";
import { CODE_COMMAND_NAMES } from "../shared/code-command-names.ts";
import type { CodeMenuCommand } from "../shared/code-contract.ts";
import { helpMenu, macAppMenu, settingsItem } from "./standard-menus.ts";
import type { StandardMenuOptions } from "./standard-menus.ts";

export interface CodeMenuOptions extends StandardMenuOptions {
  readonly command: (command: CodeMenuCommand) => void;
  readonly newWindow: () => void;
  readonly openNyte: () => void;
  readonly zoom: (step: -1 | 0 | 1) => void;
}

export function codeMenuTemplate(options: CodeMenuOptions): MenuItemConstructorOptions[] {
  const macOS = (options.platform ?? process.platform) === "darwin";
  const item = (
    command: keyof typeof CODE_COMMAND_NAMES,
    accelerator?: string,
  ): MenuItemConstructorOptions => ({
    id: command,
    label: CODE_COMMAND_NAMES[command],
    ...(accelerator === undefined ? {} : { accelerator }),
    click: () => options.command(command),
  });

  return [
    ...(macOS ? [macAppMenu(options)] : []),
    {
      label: "File",
      submenu: [
        item("new-file", "CommandOrControl+N"),
        { label: "New Window", accelerator: "Shift+CommandOrControl+N", click: options.newWindow },
        { type: "separator" },
        item("open-folder", "CommandOrControl+O"),
        item("quick-open"),
        { type: "separator" },
        item("save", "CommandOrControl+S"),
        item("save-all", "Alt+CommandOrControl+S"),
        { type: "separator" },
        item("close-tab", "CommandOrControl+W"),
        ...(macOS
          ? ([
              { role: "close", label: "Close Window", accelerator: "Shift+CommandOrControl+W" },
            ] as const)
          : ([{ type: "separator" }, settingsItem(options), { role: "quit" }] as const)),
      ],
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
        { type: "separator" },
        item("find", "CommandOrControl+F"),
        item("find-replace", "CommandOrControl+Alt+F"),
        item("format-document", "Shift+Alt+F"),
        item("organize-imports", "Shift+Alt+O"),
        item("change-language-mode", "CommandOrControl+Alt+L"),
      ],
    },
    {
      label: "View",
      submenu: [
        { label: "Switch to Nyte", accelerator: "Control+Shift+1", click: options.openNyte },
        { type: "separator" },
        item("command-menu", "CommandOrControl+Shift+P"),
        { type: "separator" },
        item("toggle-sidebar", "CommandOrControl+B"),
        item("view-files"),
        item("view-search", "CommandOrControl+Shift+F"),
        item("view-changes"),
        item("view-outline"),
        { type: "separator" },
        item("toggle-problems", "CommandOrControl+Shift+M"),
        item("toggle-terminal", "Control+`"),
        item("toggle-chat", "CommandOrControl+Alt+B"),
        { type: "separator" },
        item("split-right", "CommandOrControl+\\"),
        item("split-down"),
        item("toggle-zoom"),
        item("close-pane"),
        { type: "separator" },
        { role: "reload" },
        { role: "forceReload" },
        { role: "toggleDevTools" },
        { type: "separator" },
        { label: "Actual Size", accelerator: "CommandOrControl+0", click: () => options.zoom(0) },
        { label: "Zoom In", accelerator: "CommandOrControl+Plus", click: () => options.zoom(1) },
        { label: "Zoom Out", accelerator: "CommandOrControl+-", click: () => options.zoom(-1) },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    {
      label: "Go",
      submenu: [
        item("go-back", macOS ? "Command+[" : undefined),
        item("go-forward", macOS ? "Command+]" : undefined),
        { type: "separator" },
        item("quick-open", "CommandOrControl+P"),
        item("go-to-symbol", "CommandOrControl+Shift+O"),
        item("go-to-workspace-symbol", "CommandOrControl+T"),
        item("go-to-line", "Control+G"),
        { type: "separator" },
        item("next-tab", "CommandOrControl+Shift+]"),
        item("previous-tab", "CommandOrControl+Shift+["),
        item("last-tab", "Control+Tab"),
        { type: "separator" },
        item("go-to-definition", "F12"),
        item("go-to-type-definition"),
        item("go-to-implementation", "CommandOrControl+F12"),
        item("find-references", "Shift+F12"),
        item("call-hierarchy"),
      ],
    },
    { role: "windowMenu" },
    helpMenu(options),
  ];
}
