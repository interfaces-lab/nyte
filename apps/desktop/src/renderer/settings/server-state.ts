import type { Connection, ConnectionState } from "@nyte-ai/sdk/connect";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useRef, useState, useSyncExternalStore } from "react";
import type { ShellServerFound, ShellServerUpdate } from "../../shared/bridge-contract.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { useServerUpdate } from "../update/server-update.ts";

export type ServerStatus =
  | "running"
  | "update"
  | "starting"
  | "restarting"
  | "unresponsive"
  | "stopped";

export interface ServerState {
  readonly status: ServerStatus;
  readonly connection: ConnectionState;
  readonly found: ShellServerFound | undefined;
  readonly update: ShellServerUpdate | undefined;
  readonly refresh: () => void;
}

export const STATUS_LABEL: Readonly<Record<ServerStatus, string>> = {
  running: "Running",
  update: "Update available",
  starting: "Connecting…",
  restarting: "Restarting…",
  unresponsive: "Not responding",
  stopped: "Stopped",
};

/** Whether the server is there to answer, now or as soon as it's connected. */
export function serverThere(status: ServerStatus): boolean {
  return status !== "stopped" && status !== "unresponsive";
}

export function serverStatus(
  connection: ConnectionState,
  found: ShellServerFound | undefined,
  update: ShellServerUpdate | undefined,
): ServerStatus {
  if (update?.kind === "restarting") return "restarting";
  if (connection.kind === "open") return update?.kind === "available" ? "update" : "running";
  if (found?.unresponsive === true) return "unresponsive";
  if (found !== undefined) return found.running === undefined ? "stopped" : "starting";

  return connection.kind === "connecting" ? "starting" : "stopped";
}

export function useServerState(connection: Connection): ServerState {
  const state = useSyncExternalStore(connection.state.subscribe, connection.state.get);
  const update = useServerUpdate();
  const [found, setFound] = useState<ShellServerFound>();
  const reader = useRef<() => void>(() => undefined);

  useMountEffect(() => {
    let live = true;
    let asked = 0;

    const read = (): void => {
      asked += 1;
      const mine = asked;

      void Promise.try(() => getShellBridge().findServer()).then(
        (next) => {
          if (live && mine === asked) setFound(next);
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
    status: serverStatus(state, found, update),
    connection: state,
    found,
    update,
    refresh: () => reader.current(),
  };
}
