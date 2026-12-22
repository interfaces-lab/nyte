import { ServerError } from "../server/client.ts";
import type { Events, Params, Result } from "../server/client.ts";

export interface SavedHost {
  readonly id: string;
  readonly name: string;
  readonly address: string;
}

export function followServer(
  host: SavedHost,
  said: Pick<Result<"server.version">, "name" | "address">,
): SavedHost {
  const address = said.address ?? host.address;

  return said.name === host.name && address === host.address
    ? host
    : { id: host.id, name: said.name, address };
}

export interface PairingLink {
  readonly host: SavedHost;
  readonly token: string;
}

const PAIR_LINK = /^nyte:\/\/pair\/?(?:\?(?<query>[^#]*))?(?:#.*)?$/iu;

const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/u;

function defaultHostName(url: URL): string {
  const host = url.hostname;

  if (host.includes(":") || IPV4.test(host)) return host;

  return host.split(".")[0] || host;
}

export function parsePairingLink(text: string): PairingLink {
  const query = PAIR_LINK.exec(text.trim())?.groups?.["query"];

  if (query === undefined) throw new Error("That isn't a Nyte pairing link.");
  const values = queryValues(query);
  const address = values.get("address");
  const serverId = values.get("server")?.trim() ?? "";
  const name = values.get("name");
  const trimmedToken = values.get("token")?.trim() ?? "";

  if (address === undefined || serverId === "" || trimmedToken === "") {
    throw new Error("That pairing link is incomplete. Show a new one on the server's Mac.");
  }

  const url = parseUrl(address);

  if (
    url?.protocol !== "https:" ||
    url.username ||
    url.password ||
    (url.pathname !== "" && url.pathname !== "/") ||
    url.search ||
    url.hash
  ) {
    throw new Error(
      "That pairing link has no Tailscale address. Show a new one on the server's Mac.",
    );
  }

  return {
    host: {
      id: serverId,
      name: name?.trim() || defaultHostName(url),
      address: url.origin,
    },
    token: trimmedToken,
  };
}

export type PairOutcome =
  | { readonly kind: "paired" }
  | { readonly kind: "rejected" }
  | { readonly kind: "closed" }
  | { readonly kind: "denied"; readonly message: string }
  | { readonly kind: "unreachable"; readonly message: string }
  | { readonly kind: "cancelled" };

const ANSWER_WITHIN_MS = 15_000;

export type AskToPair = (
  params: Params<"server.pairing.request">,
  signal: AbortSignal,
) => AsyncIterable<Events<"server.pairing.request">>;

export async function requestPairing(
  ask: AskToPair,
  request: {
    readonly token: string;
    readonly name: string;
    readonly signal: AbortSignal;
    readonly onCode: (code: string) => void;
  },
): Promise<PairOutcome> {
  const { token, name, signal, onCode } = request;

  if (signal.aborted) return { kind: "cancelled" };
  const asking = new AbortController();
  const cancel = (): void => asking.abort();
  let answered = false;
  const silent = setTimeout(cancel, ANSWER_WITHIN_MS);

  signal.addEventListener("abort", cancel, { once: true });

  const ended = (): PairOutcome =>
    signal.aborted
      ? { kind: "cancelled" }
      : {
          kind: "unreachable",
          message: answered ? "The server stopped answering." : "The server didn't answer.",
        };

  try {
    for await (const event of ask({ token, name }, asking.signal)) {
      answered = true;
      clearTimeout(silent);

      switch (event.state) {
        case "waiting":
          if (event.code !== undefined) onCode(event.code);
          break;
        case "paired":
        case "rejected":
        case "closed":
          return { kind: event.state };
        default: {
          const unexpected: never = event.state;

          return {
            kind: "unreachable",
            message: `The server sent an unexpected pairing state (${String(unexpected)}).`,
          };
        }
      }
    }

    return ended();
  } catch (cause) {
    if (asking.signal.aborted) return ended();

    if (cause instanceof ServerError && cause.code === "denied") {
      return { kind: "denied", message: cause.message };
    }

    return { kind: "unreachable", message: cause instanceof Error ? cause.message : String(cause) };
  } finally {
    clearTimeout(silent);
    signal.removeEventListener("abort", cancel);
  }
}

function queryValues(query: string): Map<string, string> {
  const values = new Map<string, string>();

  for (const pair of query.split("&")) {
    const at = pair.indexOf("=");
    const key = decode(at === -1 ? pair : pair.slice(0, at));

    if (key !== undefined && at !== -1) values.set(key, decode(pair.slice(at + 1)) ?? "");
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
