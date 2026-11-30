import { createConnection } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import type { OpenWireSocket } from "@nyte-ai/sdk/client";

type Env = Readonly<Record<string, string | undefined>>;

export const SOCKET_ORIGIN = "http://localhost";

const PROBE_MS = 1000;

export function hostSocketPath(env: Env = process.env): string {
  return join(hostStateDirectory(env), "server", "nyte.sock");
}

export function hostFaultsPath(env: Env = process.env) {
  return join(hostStateDirectory(env), "logs", "host-faults.log");
}

export function hostDocsPath(env: Env = process.env) {
  return join(hostStateDirectory(env), "docs");
}

function hostStateDirectory(env: Env): string {
  return env["NYTE_HOME"] ?? join(homedir(), ".nyte");
}

export async function findRunningHost(env: Env = process.env): Promise<string | null> {
  const path = hostSocketPath(env);

  const accepted = await new Promise<boolean>((resolve) => {
    const probe = createConnection(path);

    const settle = (answer: boolean): void => {
      probe.destroy();
      resolve(answer);
    };

    probe.setTimeout(PROBE_MS, () => settle(false));
    probe.once("connect", () => settle(true));
    probe.once("error", () => settle(false));
  });

  return accepted ? path : null;
}

export function hostSocket(path: string): OpenWireSocket {
  return (url, protocol) => {
    const socket = new WebSocket(`ws+unix://${path}:${new URL(url).pathname}`, protocol);
    socket.binaryType = "arraybuffer";

    return socket;
  };
}
