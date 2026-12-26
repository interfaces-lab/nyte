import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { dirname, join } from "node:path";
import { connect } from "../server/client.ts";
import { requestPairing } from "./pairing.ts";
import type { PairingLink, PairOutcome, SavedHost } from "./pairing.ts";
import { webSocketDial } from "./web-socket-dial.ts";

export interface HostStore {
  load(): readonly SavedHost[];
  find(query: string): SavedHost | undefined;
  save(host: SavedHost): void;
  remove(id: string): void;
}

/** The hosts this machine paired with, in the file the desktop app and the TUI share. */
export function hostsPath(env: Readonly<Record<string, string | undefined>>): string {
  const home = env["NYTE_HOME"];

  return join(home !== undefined && home !== "" ? home : join(homedir(), ".nyte"), "hosts.json");
}

export function normalizeAddress(raw: string): string | null {
  try {
    const url = new URL(raw.trim());

    if (
      (url.protocol !== "https:" && url.protocol !== "http:") ||
      url.username !== "" ||
      url.password !== "" ||
      url.search !== "" ||
      url.hash !== ""
    ) {
      return null;
    }

    return url.origin;
  } catch {
    return null;
  }
}

function savedHost(value: unknown): SavedHost | null {
  if (typeof value !== "object" || value === null) return null;
  const id = "id" in value ? value.id : undefined;
  const name = "name" in value ? value.name : undefined;
  const address = "address" in value ? value.address : undefined;

  if (typeof id !== "string" || typeof name !== "string" || typeof address !== "string") {
    return null;
  }
  const normalized = normalizeAddress(address);

  if (id.trim() === "" || name.trim() === "" || normalized === null) return null;

  return { id, name, address: normalized };
}

export function fileHostStore(path: string): HostStore {
  const readHosts = (onError: "ignore" | "throw"): readonly SavedHost[] => {
    let parsed: unknown;

    try {
      parsed = JSON.parse(readFileSync(path, "utf8"));
    } catch (cause) {
      const missing =
        typeof cause === "object" && cause !== null && "code" in cause && cause.code === "ENOENT";

      if (!missing && onError === "throw") throw cause;

      return [];
    }

    return Array.isArray(parsed)
      ? parsed.flatMap((value) => {
          const host = savedHost(value);

          return host === null ? [] : [host];
        })
      : [];
  };

  const write = (hosts: readonly SavedHost[]): void => {
    const temporary = `${path}.${randomUUID()}.tmp`;

    mkdirSync(dirname(path), { recursive: true });

    try {
      writeFileSync(temporary, `${JSON.stringify(hosts, null, 2)}\n`, { mode: 0o600, flag: "wx" });
      renameSync(temporary, path);
    } catch (cause) {
      try {
        unlinkSync(temporary);
      } catch {}

      throw cause;
    }
  };

  const load = (): readonly SavedHost[] => readHosts("ignore");

  return {
    load,
    find(query) {
      const wanted = query.trim().toLowerCase();
      const origin = normalizeAddress(query);

      return load().find((host) => host.name.toLowerCase() === wanted || host.address === origin);
    },
    save(host) {
      const normalized = normalizeAddress(host.address) ?? host.address.replace(/\/+$/u, "");
      const next: SavedHost = { ...host, address: normalized };

      write([
        ...readHosts("throw").filter((one) => one.id !== next.id && one.address !== next.address),
        next,
      ]);
    },
    remove(id) {
      const hosts = readHosts("throw");
      const left = hosts.filter((host) => host.id !== id);

      if (left.length !== hosts.length) write(left);
    },
  };
}

let cachedDeviceName: Promise<string> | null = null;

function fallbackDeviceName(): string {
  return hostname().replace(/\.local$/u, "");
}

function deviceName(): Promise<string> {
  cachedDeviceName ??=
    process.platform === "darwin"
      ? new Promise<string>((resolve) => {
          execFile(
            "scutil",
            ["--get", "ComputerName"],
            { encoding: "utf8", timeout: 2000 },
            (error, stdout) => {
              const named = error === null ? stdout.trim() : "";

              resolve(named === "" ? fallbackDeviceName() : named);
            },
          );
        })
      : Promise.resolve(fallbackDeviceName());

  return cachedDeviceName;
}

export function socketUrl(address: string, path: string): string {
  const url = new URL(path, address);

  url.protocol = url.protocol === "http:" ? "ws:" : "wss:";

  return url.toString();
}

/** Asks the server a pairing link names to pair with this machine, and saves it once it has. */
export async function joinHost(
  link: PairingLink,
  hosts: Pick<HostStore, "save">,
  onCode: (code: string) => void,
  signal: AbortSignal,
): Promise<PairOutcome> {
  const { host, token } = link;
  const server = connect(webSocketDial(socketUrl(host.address, "/api/control"))());

  try {
    const outcome = await requestPairing(
      (params, asking) => server.watch("server.pairing.request", params, { signal: asking }),
      { token, name: await deviceName(), signal, onCode },
    );

    if (outcome.kind === "paired") hosts.save(host);

    return outcome;
  } finally {
    server.close();
  }
}
