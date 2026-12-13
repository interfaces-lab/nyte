import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { SignIn } from "../../providers/provider.ts";
import type { Credential } from "../accounts.ts";

export type OAuthCredential = Extract<Credential, { type: "oauth" }>;

/** A provider's own sign-in for a subscription, which lets a client that isn't theirs get tokens. */
export interface OAuthFlow {
  /** What a provider's sign-in method names. */
  readonly id: string;
  /** What the sign-in is called beside "API key". */
  readonly name: string;
  /** Walks the owner through the provider's verification and resolves with the tokens. */
  login(signIn: SignIn, fetcher: typeof fetch): Promise<OAuthCredential>;
  /** Trades the refresh token for new tokens. Rejects when the provider no longer takes it. */
  refresh(
    credential: OAuthCredential,
    fetcher: typeof fetch,
    signal: AbortSignal,
  ): Promise<OAuthCredential>;
}

export interface Pkce {
  readonly verifier: string;
  readonly challenge: string;
}

export function pkce(): Pkce {
  const verifier = randomBytes(32).toString("base64url");

  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

/** What the owner pasted back: a redirect URL, `code#state`, a query string, or the bare code. */
export function pasted(input: string): { readonly code?: string; readonly state?: string } {
  const value = input.trim();

  if (value === "") return {};

  try {
    const url = new URL(value);

    return {
      code: url.searchParams.get("code") ?? undefined,
      state: url.searchParams.get("state") ?? undefined,
    };
  } catch {}

  if (value.includes("#")) {
    const [code, state] = value.split("#", 2);

    return { code, state };
  }

  if (value.includes("code=")) {
    const params = new URLSearchParams(value);

    return { code: params.get("code") ?? undefined, state: params.get("state") ?? undefined };
  }

  return { code: value };
}

const PAGE = (title: string, body: string): string =>
  `<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font:16px system-ui;display:grid;place-items:center;height:100vh;margin:0"><main style="text-align:center"><h1 style="font-size:20px">${title}</h1><p>${body}</p></main></body>`;

export interface Callback {
  /** Resolves with the code the provider redirected with. Never settles when none comes. */
  readonly code: Promise<string>;
  close(): void;
}

/**
 * Waits on this machine's loopback for the provider's redirect, which a browser on this machine
 * follows once the owner has signed in. Resolves undefined when the port is taken, as when the
 * provider's own CLI is signing in: the owner then pastes the redirect URL instead.
 */
export function awaitCallback(options: {
  readonly port: number;
  readonly path: string;
  readonly state: string;
}): Promise<Callback | undefined> {
  const code = Promise.withResolvers<string>();
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", `http://localhost:${options.port}`);
    const given = url.searchParams.get("code");

    response.setHeader("content-type", "text/html; charset=utf-8");

    if (url.pathname !== options.path) {
      response.writeHead(404).end(PAGE("Not found", "This address only finishes a sign-in."));
    } else if (url.searchParams.get("state") !== options.state || given === null) {
      response
        .writeHead(400)
        .end(
          PAGE(
            "Sign-in not finished",
            "This page doesn't belong to the sign-in Nyte started. Start it again from Nyte.",
          ),
        );
    } else {
      response.writeHead(200).end(PAGE("Signed in", "You can close this tab and go back to Nyte."));
      code.resolve(given);
    }
  });

  return new Promise((listening) => {
    server.once("error", () => listening(undefined));
    server.listen(options.port, "127.0.0.1", () => {
      listening({
        code: code.promise,
        close() {
          server.close();
          server.closeAllConnections();
        },
      });
    });
  });
}

/** The provider's answer to a token request, or an error that says what it refused. */
export async function tokens(
  response: Response,
  what: string,
): Promise<{ readonly access: string; readonly refresh: string; readonly expiresIn: number }> {
  const body = await response.text();
  let read: unknown;

  try {
    read = JSON.parse(body);
  } catch {
    read = undefined;
  }

  const access = field(read, "access_token");
  const refresh = field(read, "refresh_token");
  const expiresIn = field(read, "expires_in");

  if (!response.ok || typeof access !== "string" || typeof refresh !== "string") {
    const said =
      field(read, "error_description") ??
      field(field(read, "error"), "message") ??
      field(read, "error");

    throw new Error(
      `${what} was refused (${response.status})${typeof said === "string" ? `: ${said}` : ""}.`,
    );
  }

  return { access, refresh, expiresIn: typeof expiresIn === "number" ? expiresIn : 3600 };
}

function field(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null && key in value
    ? Object.getOwnPropertyDescriptor(value, key)?.value
    : undefined;
}

/** Tokens are refreshed this long before they run out, so one never expires mid-request. */
export const REFRESH_EARLY_MS = 5 * 60_000;
