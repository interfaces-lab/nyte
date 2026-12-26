import type { BrowserWindow } from "electron";
import { runServer, serverStatus } from "./server-process.ts";
import type { ServerCommand, ServerStart } from "./server-process.ts";
import type { ServerInterruption } from "./server-question.ts";
import type { SettingsServer } from "./settings-verbs.ts";
import type { ServerUpdate } from "./updates/server-update.ts";

export function serverForSettings(ports: {
  readonly command: () => Promise<ServerCommand>;
  readonly updating: Pick<ServerUpdate, "state" | "restart">;
  readonly mayInterrupt: (
    interruption: ServerInterruption,
    window: BrowserWindow | null,
  ) => Promise<boolean>;
  readonly start: () => Promise<ServerStart | undefined>;
  readonly changed: () => void;
}): SettingsServer {
  return {
    found: async () => {
      const { state, version, build } = await serverStatus(await ports.command());

      if (state === "unresponsive") return { unresponsive: true };

      return state === "running" ? { running: { version, build } } : {};
    },
    update: () => ports.updating.state(),
    restart: async (window) => {
      await ports.command();
      const interruption = ports.updating.state().kind === "available" ? "update" : "restart";

      if (!(await ports.mayInterrupt(interruption, window))) return;
      await ports.updating.restart();
      ports.changed();
    },
    stop: async (window) => {
      const command = await ports.command();

      if (!(await ports.mayInterrupt("stop", window))) return;
      await runServer(command, "stop");
      ports.changed();
    },
    start: async () => {
      await ports.command();
      const started = await ports.start();

      if (started?.kind === "failed") throw new Error(started.message);
    },
  };
}
