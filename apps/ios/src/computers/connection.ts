import { ServerError } from "@nyte-ai/sdk/server";

/**
 * A server this iPhone paired with. `id` is the id the server gave itself, which keys everything
 * the app keeps for it; a different server answering at `address` is refused. `name` is what its
 * owner calls it and `address` its tailnet address, such as `https://studio.tail1234.ts.net`:
 * both follow the server, which says when either changes.
 */
export interface SavedHost {
  readonly id: string;
  readonly name: string;
  readonly address: string;
}

/**
 * A pairing link from Settings › Remote Access on the Mac: the server to save, and the one-time
 * token that asks it to pair. The token is never logged or saved.
 */
export interface PairingLink {
  readonly host: SavedHost;
  readonly token: string;
}

const PAIR_LINK = /^nyte:\/\/pair\/?(?:\?(?<query>[^#]*))?(?:#.*)?$/iu;

/** Reads `nyte://pair?address=…&server=…&name=…&token=…`. Throws with words for the person otherwise. */
export function parsePairingLink(text: string): PairingLink {
  const query = PAIR_LINK.exec(text.trim())?.groups?.query;

  if (query === undefined) throw new Error("That isn’t a Nyte pairing link.");

  return pairingLink(queryValues(query));
}

/** The link as a route's params carry it, such as when the system camera opens `nyte://pair`. */
export function pairingLink(values: Readonly<Record<string, string | undefined>>): PairingLink {
  const { address, server, name, token } = values;

  if (address === undefined || server === undefined || server === "" || !token) {
    throw new Error("That pairing link is incomplete. Show a new one on your Mac.");
  }

  const url = parseUrl(address);

  if (url?.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
    throw new Error("That pairing link has no Tailscale address. Show a new one on your Mac.");
  }

  const host = url.host;

  return {
    host: { id: server, name: name?.trim() || host.split(".")[0] || host, address: url.origin },
    token,
  };
}

/** The link as the `/pair` route's params, the way a `nyte://pair` link opens it. */
export function pairingParams(link: PairingLink): Record<string, string> {
  return {
    address: link.host.address,
    server: link.host.id,
    name: link.host.name,
    token: link.token,
  };
}

/** The host's address without its scheme, such as `studio.tail1234.ts.net`. */
export function displayAddress(host: Pick<SavedHost, "address">): string {
  return parseUrl(host.address)?.host ?? host.address;
}

/** The control socket at `address`, such as `wss://studio.tail1234.ts.net/api/control`. */
export function controlUrl(address: string): string {
  return `${address.replace(/^http/u, "ws").replace(/\/$/u, "")}/api/control`;
}

/** What a failed call says to the person. The server words its own errors; a lost connection is ours to word. */
export function describeError(cause: unknown): string {
  if (cause instanceof ServerError && cause.code === "unavailable") {
    return "Couldn’t reach your Mac. Check that Tailscale is on and the Mac is awake.";
  }

  return cause instanceof Error && cause.message !== "" ? cause.message : "Something went wrong.";
}

function queryValues(query: string): Record<string, string> {
  const values: Record<string, string> = {};

  for (const pair of query.split("&")) {
    const at = pair.indexOf("=");
    const key = decode(at === -1 ? pair : pair.slice(0, at));

    if (key !== undefined && at !== -1) values[key] = decode(pair.slice(at + 1)) ?? "";
  }

  return values;
}

function decode(text: string): string | undefined {
  try {
    return decodeURIComponent(text.replaceAll("+", " "));
  } catch {
    return undefined;
  }
}

function parseUrl(text: string): URL | undefined {
  try {
    return new URL(text);
  } catch {
    return undefined;
  }
}
