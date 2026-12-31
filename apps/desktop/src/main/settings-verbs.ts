import { BrowserWindow, ipcMain } from "electron";
import { SHELL_CHANNELS } from "../shared/bridge-contract.ts";
import type {
  ShellServerFound,
  ShellServerUpdate,
  ShellUpdates,
} from "../shared/bridge-contract.ts";
import type { UpdateChannel } from "../shared/update-state.ts";
import type { DefaultApp } from "./default-app.ts";
import { Value } from "typebox/value";
import { FrontendChange } from "./frontend.ts";
import type { DesktopFrontend } from "./frontend.ts";
import { GeneralChange } from "./general-settings.ts";
import type { GeneralSettingsStore } from "./general-settings.ts";
import { refuseUntrusted } from "./trusted-sender.ts";

export interface SettingsUpdates {
  updates(): ShellUpdates;
  check(): Promise<void>;
  restart(): Promise<void>;
  setChannel(channel: UpdateChannel): Promise<unknown>;
}

export interface SettingsServer {
  found(): Promise<ShellServerFound>;
  update(): ShellServerUpdate;
  restart(window: BrowserWindow | null): Promise<void>;
  stop(window: BrowserWindow | null): Promise<void>;
  start(): Promise<void>;
}

export interface SettingsVerbsOptions {
  readonly frontend: (
    window: BrowserWindow,
  ) => Pick<DesktopFrontend, "current" | "choose" | "restore"> | undefined;
  readonly general: GeneralSettingsStore;
  readonly defaultApp: DefaultApp;
  readonly updates: () => Promise<SettingsUpdates>;
  readonly server: SettingsServer;
  readonly openNyte: () => void;
}

export function broadcast(channel: string, value: unknown): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send(channel, value);
  }
}

/** Serves settings requests and restricts frontend changes to the bundled Settings window. */
export function registerSettingsVerbs(options: SettingsVerbsOptions): () => void {
  const frontendFor = (sender: Electron.WebContents) => {
    const window = BrowserWindow.fromWebContents(sender);

    return window === null ? undefined : options.frontend(window);
  };
  const handlers: Readonly<Record<string, Parameters<typeof ipcMain.handle>[1]>> = {
    [SHELL_CHANNELS.getFrontend]: ({ sender }) => frontendFor(sender)?.current ?? null,
    [SHELL_CHANNELS.setFrontend]: ({ sender }, change: unknown) => {
      const frontend = frontendFor(sender);

      if (frontend === undefined) throw new Error("Only Settings can switch frontends.");
      if (!Value.Check(FrontendChange, change)) throw new TypeError("Invalid frontend.");

      return change.kind === "default" ? frontend.restore() : frontend.choose(change);
    },
    [SHELL_CHANNELS.getGeneralSettings]: () => options.general.get(),
    [SHELL_CHANNELS.setGeneralSettings]: (_event, change: unknown) => {
      if (!Value.Check(GeneralChange, change)) {
        throw new TypeError(
          "Settings must name Nyte or Nyte Code, turn updates on or off, pick a Dock icon, show or hide the menu bar icon, or say whether onboarding is done",
        );
      }

      return options.general.set(change);
    },
    [SHELL_CHANNELS.getDefaultApp]: () => options.defaultApp.read(),
    [SHELL_CHANNELS.makeDefaultApp]: () => options.defaultApp.claim(),
    [SHELL_CHANNELS.getUpdates]: async () => (await options.updates()).updates(),
    [SHELL_CHANNELS.findUpdate]: async () => (await options.updates()).check(),
    [SHELL_CHANNELS.restartToUpdate]: async () => (await options.updates()).restart(),
    [SHELL_CHANNELS.setUpdateChannel]: async (_event, channel: unknown) => {
      if (channel !== "stable" && channel !== "nightly") {
        throw new TypeError("Channel must be stable or nightly");
      }
      await (await options.updates()).setChannel(channel);
    },
    [SHELL_CHANNELS.findServer]: () => options.server.found(),
    [SHELL_CHANNELS.getServerUpdate]: () => options.server.update(),
    [SHELL_CHANNELS.restartServer]: ({ sender }) =>
      options.server.restart(BrowserWindow.fromWebContents(sender)),
    [SHELL_CHANNELS.stopServer]: ({ sender }) =>
      options.server.stop(BrowserWindow.fromWebContents(sender)),
    [SHELL_CHANNELS.startServer]: () => options.server.start(),
    [SHELL_CHANNELS.restartOnboarding]: async () => {
      await options.general.set({ onboarded: false });
      options.openNyte();
    },
  };

  for (const [channel, handler] of Object.entries(handlers)) {
    ipcMain.handle(channel, refuseUntrusted(handler));
  }
  const unsubscribe = options.general.subscribe((settings) =>
    broadcast(SHELL_CHANNELS.onGeneralSettingsChange, settings),
  );

  return () => {
    unsubscribe();
    for (const channel of Object.keys(handlers)) ipcMain.removeHandler(channel);
  };
}
