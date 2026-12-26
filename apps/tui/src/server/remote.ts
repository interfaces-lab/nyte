import { homedir } from "node:os";
import { followServer, parsePairingLink } from "@nyte-ai/sdk/connect";
import type { Connection, PairOutcome, SavedHost } from "@nyte-ai/sdk/connect";
import { joinHost, socketUrl } from "@nyte-ai/sdk/connect/node";
import type { HostStore } from "@nyte-ai/sdk/connect/node";
import type { JoinOutcome, RemotePort } from "../effects/ports.ts";
import { forwardPorts } from "./port-forwarder.ts";
import { attachmentsFor, startFolder } from "./remote-files.ts";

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

      told.host(host.name);
      const outcome = await joinHost(link, hosts, told.code, signal);

      return outcome.kind === "paired" ? { kind: "paired", host } : refused(outcome, host.name);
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
