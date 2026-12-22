import type { Connection, ConnectionState } from "@nyte-ai/sdk/connect";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useRef, useState, useSyncExternalStore } from "react";
import type { ShellServerDrift, ShellServerUpdate } from "../../shared/bridge-contract.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { useServerUpdate } from "../sidebar/server-update.ts";

/**
 * How the Nyte Server entry reads. `update` means the app updated and the server still has to
 * restart to finish it.
 */
export type ServerStatus = "running" | "update" | "starting" | "stopped";

/** The server as the Settings window sees it, from {@link useServerState}. */
export interface ServerState {
  readonly status: ServerStatus;
  /** This window's connection to the server. */
  readonly connection: ConnectionState;
  /**
   * The build that runs, when one does. It is `undefined` until the main process answers, and stays
   * so where it can't.
   */
  readonly drift: ShellServerDrift | undefined;
  /** Where the server stands after the app updated, from an app that finishes updates by itself. */
  readonly update: ShellServerUpdate | undefined;
  /** Reads the builds again. Call it after a restart, a stop or a start. */
  readonly refresh: () => void;
}

/** The label shown for each status. */
export const STATUS_LABEL: Readonly<Record<ServerStatus, string>> = {
  running: "Running",
  update: "Update almost done",
  starting: "Connecting",
  stopped: "Stopped",
};

/**
 * Works out the entry's status from this window's connection, the build main reads and the update
 * main finishes. A restart that finishes an update closes the connection, and still reads as the
 * update.
 */
export function serverStatus(
  connection: ConnectionState,
  drift: ShellServerDrift | undefined,
  update: ShellServerUpdate | undefined,
): ServerStatus {
  if (update?.kind === "restarting") return "update";
  if (connection.kind === "open") return update?.kind === "waiting" ? "update" : "running";
  if (drift !== undefined) return drift.running === undefined ? "stopped" : "starting";

  return connection.kind === "connecting" ? "starting" : "stopped";
}

/**
 * Follows the server for the Settings window: this window's connection, the build that runs and
 * the update it still has to finish, from the main process. It reads the build again whenever the
 * connection changes or the window comes forward.
 */
export function useServerState(connection: Connection): ServerState {
  const state = useSyncExternalStore(connection.state.subscribe, connection.state.get);
  const update = useServerUpdate();
  const [drift, setDrift] = useState<ShellServerDrift>();
  const reader = useRef<() => void>(() => undefined);

  useMountEffect(() => {
    let live = true;
    let asked = 0;

    const read = (): void => {
      asked += 1;
      const mine = asked;

      void Promise.try(() => getShellBridge().getServerDrift()).then(
        (next) => {
          if (live && mine === asked) setDrift(next);
        },
        () => undefined,
      );
    };

    let kind = connection.state.get().kind;
    const stop = connection.state.subscribe(() => {
      const next = connection.state.get().kind;

      if (next !== kind) read();
      kind = next;
    });

    reader.current = read;
    read();
    window.addEventListener("focus", read);

    return () => {
      live = false;
      stop();
      window.removeEventListener("focus", read);
    };
  });

  return {
    status: serverStatus(state, drift, update),
    connection: state,
    drift,
    update,
    refresh: () => reader.current(),
  };
}
