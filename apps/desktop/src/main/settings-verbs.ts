import { BrowserWindow, ipcMain } from "electron";
import { SHELL_CHANNELS } from "../shared/bridge-contract.ts";
import type {
  ShellServerDrift,
  ShellServerUpdate,
  ShellUpdates,
} from "../shared/bridge-contract.ts";
import type { UpdateChannel } from "../shared/update-state.ts";
import type { DefaultApp } from "./default-app.ts";
import { Value } from "typebox/value";
import { GeneralChange } from "./general-settings.ts";
import type { GeneralSettingsStore } from "./general-settings.ts";
import { refuseUntrusted } from "./trusted-sender.ts";

/** The update controls the update card in General uses. */
export interface SettingsUpdates {
  /** Returns what the update card shows: versions, channel, state and any staged build. */
  updates(): ShellUpdates;
  /** Checks the feed for an update now. */
  check(): Promise<void>;
  /** Restarts into the update that is ready, a staged build first. */
  restart(): Promise<void>;
  /** Switches the update channel. */
  setChannel(channel: UpdateChannel): Promise<unknown>;
}

/** The server controls the Server page uses. `server-control.ts` does the work. */
export interface SettingsServer {
  /** Reads which server build runs and which one this app would start. */
  drift(): Promise<ShellServerDrift>;
  /** Returns whether the server still has to restart to finish an update, and what for. */
  update(): ShellServerUpdate;
  /** Restarts the server on this app's build. */
  restart(): Promise<void>;
  /** Stops the server. */
  stop(): Promise<void>;
  /** Starts the server when none runs. */
  start(): Promise<void>;
}

/** What {@link registerSettingsVerbs} answers the Settings pages with. */
export interface SettingsVerbsOptions {
  /** The General settings store. */
  readonly general: GeneralSettingsStore;
  /** Reads and claims the default app for code files. */
  readonly defaultApp: DefaultApp;
  /** Resolves to the update controls once they are set up, which happens after launch. */
  readonly updates: () => Promise<SettingsUpdates>;
  /** The server controls. */
  readonly server: SettingsServer;
}

/**
 * Sends `value` on `channel` to every open window, for the pages that follow the main process's
 * state.
 */
export function broadcast(channel: string, value: unknown): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send(channel, value);
  }
}

/**
 * Registers the IPC handlers behind the General, Updates and Server settings pages, and sends
 * every window the General settings each time they change. Calls from anywhere but an app
 * window's main frame are refused. Returns a function that removes every handler.
 */
export function registerSettingsVerbs(options: SettingsVerbsOptions): () => void {
  const handlers: Readonly<Record<string, Parameters<typeof ipcMain.handle>[1]>> = {
    [SHELL_CHANNELS.getGeneralSettings]: () => options.general.get(),
    [SHELL_CHANNELS.setGeneralSettings]: (_event, change: unknown) => {
      if (!Value.Check(GeneralChange, change)) {
        throw new TypeError("Settings must name Nyte or Nyte Code, and turn updates on or off");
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
    [SHELL_CHANNELS.getServerUpdate]: () => options.server.update(),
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
