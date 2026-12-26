import type { MenuItemConstructorOptions, NativeImage } from "electron";
import type { ShellMenuCommand } from "../shared/bridge-contract.ts";

export interface AppMenuOptions {
  readonly platform?: NodeJS.Platform;
  readonly name: string;
  readonly dispatch: (command: ShellMenuCommand) => void;
  readonly newWindow: () => void;
  readonly checkForUpdates: () => void;
  readonly openSettings: () => void;
  readonly installCli?: () => void;
  readonly createMenuSymbol?: (name: string) => NativeImage | undefined;
}

export function applicationMenuTemplate(options: AppMenuOptions): MenuItemConstructorOptions[] {
  const platform = options.platform ?? process.platform;
  const macOS = platform === "darwin";
  const { name } = options;

  const about: MenuItemConstructorOptions = {
    label: `About ${name}`,
    click: () => options.dispatch("about"),
  };

  const update: MenuItemConstructorOptions = {
    id: "check-for-updates",
    label: "Check for Updates…",
    click: options.checkForUpdates,
  };

  const settings: MenuItemConstructorOptions = {
    label: "Settings…",
    accelerator: "CommandOrControl+,",
    click: options.openSettings,
  };

  const fileActions: MenuItemConstructorOptions[] = [
    {
      label: "New Window",
      accelerator: "Shift+CommandOrControl+N",
      click: options.newWindow,
    },
    {
      label: "New Chat",
      accelerator: "CommandOrControl+N",
      click: () => options.dispatch("new-chat"),
    },
    {
      label: "Open Folder…",
      accelerator: "CommandOrControl+O",
      click: () => options.dispatch("open-folder"),
    },
  ];

  const chatActions: MenuItemConstructorOptions[] = [
    {
      label: "Archive Chat",
      accelerator: "Shift+CommandOrControl+A",
      click: () => options.dispatch("archive-chat"),
    },
  ];

  const paneActions: MenuItemConstructorOptions[] = [
    {
      label: "Split Right",
      accelerator: "CommandOrControl+D",
      click: () => options.dispatch("split-right"),
    },
    {
      label: "Split Down",
      accelerator: "Shift+CommandOrControl+D",
      click: () => options.dispatch("split-down"),
    },
    {
      label: "Close Pane",
      accelerator: "CommandOrControl+W",
      click: () => options.dispatch("close-pane"),
    },
  ];

  const installCli: MenuItemConstructorOptions | undefined =
    options.installCli === undefined
      ? undefined
      : { id: "install-cli", label: "Install Command-Line Tool…", click: options.installCli };

  const updateIcon = macOS ? options.createMenuSymbol?.("arrow.down.circle") : undefined;
  const cliIcon = macOS ? options.createMenuSymbol?.("terminal") : undefined;
  const quitIcon = macOS ? options.createMenuSymbol?.("xmark.square") : undefined;

  return [
    ...(macOS
      ? [
          {
            label: name,
            submenu: [
              about,
              { ...update, ...(updateIcon === undefined ? {} : { icon: updateIcon }) },
              ...(installCli === undefined
                ? []
                : [{ ...installCli, ...(cliIcon === undefined ? {} : { icon: cliIcon }) }]),
              { type: "separator" },
              settings,
              { type: "separator" },
              { role: "services" },
              { type: "separator" },
              { role: "hide" },
              { role: "hideOthers" },
              { role: "unhide" },
              { type: "separator" },
              { role: "quit", ...(quitIcon === undefined ? {} : { icon: quitIcon }) },
            ],
          } satisfies MenuItemConstructorOptions,
        ]
      : []),
    {
      label: "File",
      submenu: macOS
        ? [
            ...fileActions,
            { type: "separator" },
            ...chatActions,
            { type: "separator" },
            ...paneActions,
            { role: "close", accelerator: "Shift+CommandOrControl+W" },
          ]
        : [
            ...fileActions,
            { type: "separator" },
            ...chatActions,
            { type: "separator" },
            ...paneActions,
            { type: "separator" },
            update,
            ...(installCli === undefined ? [] : [installCli]),
            { type: "separator" },
            settings,
            { role: "quit" },
          ],
    },
    { role: "editMenu" },
    {
      label: "View",
      submenu: [
        {
          label: "Nyte Code",
          accelerator: "Control+Shift+2",
          click: () => options.dispatch("open-code"),
        },
        { type: "separator" },
        {
          label: "Toggle Sidebar",
          accelerator: "CommandOrControl+B",
          click: () => options.dispatch("toggle-sidebar"),
        },
        {
          label: "Search",
          accelerator: "CommandOrControl+K",
          click: () => options.dispatch("search"),
        },
        {
          label: "Focus Composer",
          accelerator: "CommandOrControl+L",
          click: () => options.dispatch("focus-composer"),
        },
        { type: "separator" },
        {
          label: "Next Chat",
          accelerator: "Shift+CommandOrControl+]",
          click: () => options.dispatch("next-chat"),
        },
        {
          label: "Previous Chat",
          accelerator: "Shift+CommandOrControl+[",
          click: () => options.dispatch("previous-chat"),
        },
        {
          label: "Next Chat That Needs You",
          accelerator: "Shift+CommandOrControl+J",
          click: () => options.dispatch("next-needing-you"),
        },
        { type: "separator" },
        {
          label: "Actual Size",
          accelerator: "CommandOrControl+0",
          click: () => options.dispatch("zoom-reset"),
        },
        {
          label: "Zoom In",
          accelerator: "CommandOrControl+Plus",
          click: () => options.dispatch("zoom-in"),
        },
        {
          label: "Zoom Out",
          accelerator: "CommandOrControl+-",
          click: () => options.dispatch("zoom-out"),
        },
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
    {
      role: "help",
      submenu: macOS ? [] : [about, update],
    },
  ];
}
