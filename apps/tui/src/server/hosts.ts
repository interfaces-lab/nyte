import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { SavedHost } from "@nyte-ai/sdk/connect";

/** The servers this Mac paired with, kept in `hosts.json` beside its own Nyte home. */
export interface HostStore {
  load(): readonly SavedHost[];
  /** The host named `query`, by its name in any case or its address. */
  find(query: string): SavedHost | undefined;
  /** Keeps `host`, replacing any prior entry with its ID or normalized address. */
  save(host: SavedHost): void;
}

export function hostsPath(env: Readonly<Record<string, string | undefined>>): string {
  const home = env["NYTE_HOME"];

  return join(home !== undefined && home !== "" ? home : join(homedir(), ".nyte"), "hosts.json");
}

/** Normalizes an http/https server URL to its canonical origin, or returns null when invalid. */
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

function errorCode(cause: unknown): string | undefined {
  return typeof cause === "object" &&
    cause !== null &&
    "code" in cause &&
    typeof cause.code === "string"
    ? cause.code
    : undefined;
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
    let raw: string;

    try {
      raw = readFileSync(path, "utf8");
    } catch (cause) {
      if (errorCode(cause) === "ENOENT") return [];
      if (onError === "throw") throw cause;

      return [];
    }

    let parsed: unknown;

    try {
      parsed = JSON.parse(raw);
    } catch (cause) {
      if (onError === "throw") throw cause;

      return [];
    }

    return Array.isArray(parsed)
      ? parsed.flatMap((value) => {
          const host = savedHost(value);

          return host === null ? [] : [host];
        })
      : [];
  };

  const load = (): readonly SavedHost[] => readHosts("ignore");

  return {
    load,
    find(query) {
      const wanted = query.trim().toLowerCase();
      const origin = normalizeAddress(query);
      const hosts = load();

      return hosts.find(
        (host) =>
          host.name.toLowerCase() === wanted ||
          (origin !== null && host.address === origin) ||
          host.address === query.trim().replace(/\/+$/u, ""),
      );
    },
    save(host) {
      const normalized = normalizeAddress(host.address) ?? host.address.replace(/\/+$/u, "");
      const next: SavedHost = { ...host, address: normalized };
      const existing = readHosts("throw");
      const kept = [
        ...existing.filter((one) => one.id !== next.id && one.address !== next.address),
        next,
      ];
      const temporary = `${path}.${randomUUID()}.tmp`;

      mkdirSync(dirname(path), { recursive: true });

      try {
        writeFileSync(temporary, `${JSON.stringify(kept, null, 2)}\n`, {
          mode: 0o600,
          flag: "wx",
        });
        renameSync(temporary, path);
      } catch (cause) {
        try {
          unlinkSync(temporary);
        } catch {}

        throw cause;
      }
    },
  };
}
