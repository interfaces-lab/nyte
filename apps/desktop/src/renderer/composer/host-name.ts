import type { Connection } from "@nyte-ai/sdk/connect";
import { useState, useSyncExternalStore } from "react";
import { getShellBridge } from "../lib/shell-bridge.ts";

const NO_UPDATES = (): (() => void) => () => undefined;

/**
 * The name of the server `connection` reaches, kept through a reconnect, or this computer's when
 * the server hasn't said yet.
 */
export function useHostName(connection: Connection | undefined): string {
  const read = (): string | undefined => {
    const state = connection?.state.get();

    return state?.kind === "open" ? state.server.name : undefined;
  };
  const live = useSyncExternalStore(connection?.state.subscribe ?? NO_UPDATES, read, read);
  const [known, setKnown] = useState(live);

  if (live !== undefined && live !== known) setKnown(live);

  const name = live ?? known;

  if (name !== undefined) return name;
  const { platform } = getShellBridge();

  return platform === "darwin" ? "This Mac" : platform === "win32" ? "This PC" : "This Computer";
}
