import type { Connection, ConnectionState } from "@nyte-ai/sdk/connect";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useRef, useState, useSyncExternalStore } from "react";
import type { ShellServerDrift } from "../../shared/bridge-contract.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";

/** How the Nyte Server entry reads: running, running an older build than installed, starting or stopped. */
export type ServerStatus = "running" | "update" | "starting" | "stopped";

export interface ServerState {
  readonly status: ServerStatus;
  readonly connection: ConnectionState;
  /** Which build runs beside the installed one; nothing until main answers, or where it can't. */
  readonly drift: ShellServerDrift | undefined;
  /** Reads the builds again, after a restart, a stop or a start. */
  readonly refresh: () => void;
}

export const STATUS_LABEL: Readonly<Record<ServerStatus, string>> = {
  running: "Running",
  update: "Update ready",
  starting: "Connecting",
  stopped: "Stopped",
};

/** Whether the server runs a build other than the one this app would start. */
export function drifted(drift: ShellServerDrift | undefined): boolean {
  return drift?.running !== undefined && drift.running.build !== drift.installed.build;
}

/** The entry's status from this window's connection and the builds main reads. */
export function serverStatus(
  connection: ConnectionState,
  drift: ShellServerDrift | undefined,
): ServerStatus {
  if (connection.kind === "open") return drifted(drift) ? "update" : "running";
  if (drift !== undefined) return drift.running === undefined ? "stopped" : "starting";

  return connection.kind === "connecting" ? "starting" : "stopped";
}

/**
 * Follows the server for the Settings window: this window's connection, and the running and
 * installed builds from main, read again whenever the connection changes or the window comes
 * forward, since an install puts a new build in place while the window is open.
 */
export function useServerState(connection: Connection): ServerState {
  const state = useSyncExternalStore(connection.state.subscribe, connection.state.get);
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
    status: serverStatus(state, drift),
    connection: state,
    drift,
    refresh: () => reader.current(),
  };
}
