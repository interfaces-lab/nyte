import { execFile } from "node:child_process";
import { homedir, hostname } from "node:os";
import { followServer, parsePairingLink, requestPairing } from "@nyte-ai/sdk/connect";
import type { Connection, PairOutcome, SavedHost } from "@nyte-ai/sdk/connect";
import { connect } from "@nyte-ai/sdk/server";
import type { JoinOutcome, RemotePort } from "../effects/ports.ts";
import type { HostStore } from "./hosts.ts";
import { forwardPorts } from "./port-forwarder.ts";
import { attachmentsFor, startFolder } from "./remote-files.ts";
import { socketUrl } from "./endpoint.ts";

let cachedDeviceName: Promise<string> | null = null;

function fallbackDeviceName(): string {
  return hostname().replace(/\.local$/u, "");
}

/** What people call this Mac: its computer name, else its host name. */
export function deviceName(): Promise<string> {
  if (cachedDeviceName !== null) return cachedDeviceName;

  if (process.platform !== "darwin") {
    cachedDeviceName = Promise.resolve(fallbackDeviceName());

    return cachedDeviceName;
  }

  cachedDeviceName = new Promise<string>((resolve) => {
    execFile(
      "scutil",
      ["--get", "ComputerName"],
      { encoding: "utf8", timeout: 2000 },
      (error, stdout) => {
        const named = error === null ? stdout.trim() : "";

        resolve(named === "" ? fallbackDeviceName() : named);
      },
    );
  });

  return cachedDeviceName;
}

function refused(outcome: PairOutcome, name: string): JoinOutcome {
  switch (outcome.kind) {
    case "paired":
    case "cancelled":
      return { kind: "cancelled" };
    case "rejected":
      return {
        kind: "failed",
        text: `${name} turned this Mac away. Copy a new link on ${name} to try again.`,
      };
    case "closed":
      return {
        kind: "failed",
        text: `The code on ${name} was withdrawn or expired, or another device paired first. Copy a new link on ${name} and paste it here.`,
      };
    case "denied":
      return { kind: "failed", text: outcome.message };
    case "unreachable":
      return {
        kind: "failed",
        text: `Couldn't reach ${name}: ${outcome.message} Check that it's awake with remote access on, and that this Mac is on the same tailnet.`,
      };
    default: {
      const _exhaustive: never = outcome;

      return _exhaustive;
    }
  }
}

/** The localhost port a sign-in page sends the browser back to, from its `redirect_uri`. */
export function callbackPort(url: string): number | null {
  try {
    const redirect = new URL(new URL(url).searchParams.get("redirect_uri") ?? "");

    if (redirect.protocol !== "http:" && redirect.protocol !== "https:") return null;
    if (!["localhost", "127.0.0.1", "[::1]"].includes(redirect.hostname)) return null;
    if (redirect.port === "") return null;
    const port = Number(redirect.port);

    return Number.isInteger(port) && port >= 1024 && port <= 65_535 ? port : null;
  } catch {
    return null;
  }
}

export interface RemoteSession extends RemotePort {
  close(): void;
}

/** The remote side of one connection to a server at `address`, which follows a saved `host`. */
export function remotePort(options: {
  readonly address: string;
  readonly host: SavedHost | null;
  readonly connection: Connection;
  readonly hosts: HostStore;
  readonly rejoin: (host: SavedHost) => void;
}): RemoteSession {
  const { address, connection, hosts } = options;
  const following = new AbortController();

  let saved = options.host;

  void (async () => {
    if (saved === null) return;

    for await (const said of connection.watch("server.watch", {}, { signal: following.signal })) {
      const next = followServer(saved, said);

      if (next !== saved) hosts.save((saved = next));
    }
  })().catch(() => undefined);

  const statRemote = (path: string) => connection.call("files.stat", { path });
  const forwarder = forwardPorts({
    connection: {
      state: connection.state,
      ticket: async (port, signal) =>
        (await connection.call("ports.forward", { port }, { signal })).ticket,
      ports: (signal) => connection.watch("ports.watch", {}, { signal }),
    },
    dataUrl: socketUrl(address, "/api/data"),
  });

  return {
    async join(text, told, signal) {
      let link;

      try {
        link = parsePairingLink(text);
      } catch (cause) {
        return { kind: "failed", text: cause instanceof Error ? cause.message : String(cause) };
      }

      const { host } = link;
      const namePromise = deviceName();
      const server = connect(new WebSocket(socketUrl(host.address, "/api/control")));

      told.host(host.name);

      try {
        const outcome = await requestPairing(
          (params, asking) => server.watch("server.pairing.request", params, { signal: asking }),
          { token: link.token, name: await namePromise, signal, onCode: told.code },
        );

        if (outcome.kind !== "paired") return refused(outcome, host.name);
        hosts.save(host);

        return { kind: "paired", host };
      } finally {
        server.close();
      }
    },
    rejoin: options.rejoin,
    startFolder: (cwd, serverHome) =>
      startFolder({ localCwd: cwd, localHome: homedir(), serverHome, statRemote }),
    attachments: (text) => attachmentsFor({ text, localHome: homedir(), statRemote }),
    async ensureCallback(url) {
      const port = callbackPort(url);

      if (port === null) return true;

      return forwarder.ensure(port);
    },
    close() {
      following.abort();
      forwarder.close();
    },
  };
}
