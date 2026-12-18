import { BrowserWindow, ipcMain } from "electron";
import { SHELL_CHANNELS } from "../shared/bridge-contract.ts";
import type { ShellServerDrift, ShellUpdates } from "../shared/bridge-contract.ts";
import type { UpdateChannel } from "../shared/update-state.ts";
import type { DefaultApp } from "./default-app.ts";
import { Value } from "typebox/value";
import { GeneralChange } from "./general-settings.ts";
import type { GeneralSettingsStore } from "./general-settings.ts";
import { refuseUntrusted } from "./trusted-sender.ts";

/** The part of `registerUpdates`' answer the Updates page uses. */
export interface SettingsUpdates {
  updates(): ShellUpdates;
  check(): Promise<void>;
  /** Offers the restart into the update that is ready. */
  restart(): Promise<void>;
  setChannel(channel: UpdateChannel): Promise<unknown>;
}

/** What the Server page asks of main about the server process, through `server-control.ts`. */
export interface SettingsServer {
  drift(): Promise<ShellServerDrift>;
  restart(): Promise<void>;
  stop(): Promise<void>;
  start(): Promise<void>;
}

export interface SettingsVerbsOptions {
  readonly general: GeneralSettingsStore;
  readonly defaultApp: DefaultApp;
  /** Updates once they are set up, which happens after the first window opens. */
  readonly updates: () => Promise<SettingsUpdates>;
  readonly server: SettingsServer;
}

/** Sends `channel` and `value` to every window, for the pages that follow main's state. */
export function broadcast(channel: string, value: unknown): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send(channel, value);
  }
}

/** What the General, Updates and Server pages ask of main. Answers a function that removes every handler. */
export function registerSettingsVerbs(options: SettingsVerbsOptions): () => void {
  const handlers: Readonly<Record<string, Parameters<typeof ipcMain.handle>[1]>> = {
    [SHELL_CHANNELS.getGeneralSettings]: () => options.general.get(),
    [SHELL_CHANNELS.setGeneralSettings]: (_event, change: unknown) => {
      if (!Value.Check(GeneralChange, change)) {
        throw new TypeError("Settings must name Nyte or Nyte Code");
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
    [SHELL_CHANNELS.getServerDrift]: () => options.server.drift(),
    [SHELL_CHANNELS.restartServer]: () => options.server.restart(),
    [SHELL_CHANNELS.stopServer]: () => options.server.stop(),
    [SHELL_CHANNELS.startServer]: () => options.server.start(),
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
