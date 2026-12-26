import type { MenuItemConstructorOptions } from "electron";
import type { CodeMenuCommand } from "../shared/code-contract.ts";

export interface CodeMenuOptions {
  readonly platform?: NodeJS.Platform;
  readonly name: string;
  readonly command: (command: CodeMenuCommand) => void;
  readonly newWindow: () => void;
  readonly openNyte: () => void;
  readonly openSettings: () => void;
  readonly zoom: (step: -1 | 0 | 1) => void;
}

export function codeMenuTemplate(options: CodeMenuOptions): MenuItemConstructorOptions[] {
  const macOS = (options.platform ?? process.platform) === "darwin";
  const send = (command: CodeMenuCommand) => () => options.command(command);

  const settings: MenuItemConstructorOptions = {
    label: "Settings…",
    accelerator: "CommandOrControl+,",
    click: options.openSettings,
  };

  return [
    ...(macOS
      ? [
          {
            label: options.name,
            submenu: [
              { role: "about" },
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
      submenu: [
        { label: "New File…", accelerator: "CommandOrControl+N", click: send("new-file") },
        { label: "New Window", accelerator: "Shift+CommandOrControl+N", click: options.newWindow },
        { type: "separator" },
        { label: "Open Folder…", accelerator: "CommandOrControl+O", click: send("open-folder") },
        { label: "Go to File…", click: send("quick-open") },
        { type: "separator" },
        { label: "Save", accelerator: "CommandOrControl+S", click: send("save") },
        { label: "Save All", accelerator: "Alt+CommandOrControl+S", click: send("save-all") },
        { type: "separator" },
        { label: "Close Tab", accelerator: "CommandOrControl+W", click: send("close-tab") },
        ...(macOS
          ? ([
              { role: "close", label: "Close Window", accelerator: "Shift+CommandOrControl+W" },
            ] as const)
          : ([{ type: "separator" }, settings, { role: "quit" }] as const)),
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
        { label: "Find…", accelerator: "CommandOrControl+F", click: send("find") },
        {
          label: "Find and Replace…",
          accelerator: "CommandOrControl+Alt+F",
          click: send("find-replace"),
        },
        { label: "Format Document", accelerator: "Shift+Alt+F", click: send("format-document") },
      ],
    },
    {
      label: "View",
      submenu: [
        { label: "Switch to Nyte", accelerator: "Control+Shift+1", click: options.openNyte },
        { type: "separator" },
        {
          label: "Command Menu…",
          accelerator: "CommandOrControl+Shift+P",
          click: send("command-menu"),
        },
        { type: "separator" },
        {
          label: "Toggle Sidebar",
          accelerator: "CommandOrControl+B",
          click: send("toggle-sidebar"),
        },
        { label: "Show Files", click: send("view-files") },
        {
          label: "Search in Folder",
          accelerator: "CommandOrControl+Shift+F",
          click: send("view-search"),
        },
        { label: "Show Changes", click: send("view-changes") },
        { label: "Show Outline", click: send("view-outline") },
        { type: "separator" },
        {
          label: "Toggle Problems",
          accelerator: "CommandOrControl+Shift+M",
          click: send("toggle-problems"),
        },
        { label: "Toggle Terminal", accelerator: "Control+`", click: send("toggle-terminal") },
        { label: "Toggle Chat", accelerator: "CommandOrControl+Alt+B", click: send("toggle-chat") },
        { type: "separator" },
        { label: "Split Right", accelerator: "CommandOrControl+\\", click: send("split-right") },
        { label: "Split Down", click: send("split-down") },
        { label: "Maximize Pane", click: send("toggle-zoom") },
        { label: "Close Pane", click: send("close-pane") },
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
        {
          label: "Go Back",
          click: send("go-back"),
          ...(macOS ? { accelerator: "Command+[" } : {}),
        },
        {
          label: "Go Forward",
          click: send("go-forward"),
          ...(macOS ? { accelerator: "Command+]" } : {}),
        },
        { type: "separator" },
        { label: "Go to File…", accelerator: "CommandOrControl+P", click: send("quick-open") },
        {
          label: "Go to Symbol…",
          accelerator: "CommandOrControl+Shift+O",
          click: send("go-to-symbol"),
        },
        {
          label: "Go to Symbol in Folder…",
          accelerator: "CommandOrControl+T",
          click: send("go-to-workspace-symbol"),
        },
        { label: "Go to Line…", accelerator: "Control+G", click: send("go-to-line") },
        { type: "separator" },
        { label: "Next Tab", accelerator: "CommandOrControl+Shift+]", click: send("next-tab") },
        {
          label: "Previous Tab",
          accelerator: "CommandOrControl+Shift+[",
          click: send("previous-tab"),
        },
        { label: "Last Used Tab", accelerator: "Control+Tab", click: send("last-tab") },
        { type: "separator" },
        { label: "Go to Definition", accelerator: "F12", click: send("go-to-definition") },
        { label: "Go to Type Definition", click: send("go-to-type-definition") },
        {
          label: "Go to Implementations",
          accelerator: "CommandOrControl+F12",
          click: send("go-to-implementation"),
        },
        { label: "Find All References", accelerator: "Shift+F12", click: send("find-references") },
        { label: "Show Call Hierarchy", click: send("call-hierarchy") },
      ],
    },
    { role: "windowMenu" },
  ];
}
