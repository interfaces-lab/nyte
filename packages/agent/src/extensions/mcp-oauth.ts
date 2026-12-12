import { createHash } from "node:crypto";
import {
  auth,
  extractWWWAuthenticateParams,
  UnauthorizedError,
} from "@modelcontextprotocol/sdk/client/auth.js";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type {
  OAuthClientInformationMixed,
  OAuthClientMetadata,
  OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import type { FetchLike } from "@modelcontextprotocol/sdk/shared/transport.js";
import { ServerError } from "@nyte-ai/sdk/server";
import type { ModelsStep, Server } from "@nyte-ai/sdk/server";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { OAuthCallbackServer } from "./mcp-callback.ts";

const CALLBACK_HOST = "127.0.0.1";

const CALLBACK_PATH = "/callback";

const FALLBACK_REDIRECT_URL = `http://${CALLBACK_HOST}${CALLBACK_PATH}`;

const REFRESH_SKEW_MS = 30_000;

const REQUEST_TIMEOUT_MS = 15_000;

const SIGN_IN_TIMEOUT_MS = 5 * 60 * 1000;

const BLOB = "mcp-auth";

const WRITE_ATTEMPTS = 5;

export { UnauthorizedError };

/** What a server's 401 or 403 said about the sign-in it wants. */
export type OAuthChallenge = ReturnType<typeof extractWWWAuthenticateParams>;

const tokens = Type.Object({
  access_token: Type.String(),
  token_type: Type.String(),
  expires_in: Type.Optional(Type.Number()),
  scope: Type.Optional(Type.String()),
  refresh_token: Type.Optional(Type.String()),
  id_token: Type.Optional(Type.String()),
});

const storedState = Type.Object({
  serverUrl: Type.String(),
  clientInformation: Type.Optional(
    Type.Object({
      client_id: Type.String(),
      client_secret: Type.Optional(Type.String()),
      client_id_issued_at: Type.Optional(Type.Number()),
      client_secret_expires_at: Type.Optional(Type.Number()),
      redirect_uris: Type.Optional(Type.Array(Type.String())),
    }),
  ),
  tokens: Type.Optional(tokens),
  tokensExpireAt: Type.Optional(Type.Number()),
  codeVerifier: Type.Optional(Type.String()),
  oauthState: Type.Optional(Type.String()),
});

interface McpOAuthState {
  serverUrl: string;
  clientInformation?: OAuthClientInformationMixed;
  tokens?: OAuthTokens;
  tokensExpireAt?: number;
  codeVerifier?: string;
  oauthState?: string;
}

export interface McpOAuthStateStore {
  load(): Promise<McpOAuthState | undefined>;
  save(state: McpOAuthState): Promise<void>;
}

export interface Secrets {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
}

/**
 * Every MCP server's sign-in, kept in the server's store as one blob only the engine reads, as
 * the old host kept them in mcp-auth.json. A write is made against the version it was read at,
 * and again from the newer one when another writer got there first.
 */
export function blobSecrets(server: Server): Secrets {
  const read = async (): Promise<{ held: Record<string, unknown>; version: string }> => {
    const blob = await server.call("blobs.read", { name: BLOB });
    const parsed: unknown = blob.value === undefined ? {} : JSON.parse(blob.value);
    const held =
      typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
        ? Object.fromEntries(Object.entries(parsed))
        : {};

    return { held, version: blob.version ?? "absent" };
  };

  return {
    async get(key) {
      return (await read()).held[key];
    },
    async set(key, value) {
      for (let attempt = 1; ; attempt += 1) {
        const { held, version } = await read();

        try {
          await server.call("blobs.write", {
            name: BLOB,
            value: JSON.stringify({ ...held, [key]: value }),
            expect: version,
          });

          return;
        } catch (error) {
          const stale = error instanceof ServerError && error.code === "conflict";

          if (!stale || attempt === WRITE_ATTEMPTS) throw error;
        }
      }
    },
  };
}

export function oauthKey(server: string, url: string): string {
  return `oauth:${server}:${createHash("sha256").update(url).digest("hex").slice(0, 16)}`;
}

export function oauthStore(secrets: Secrets, key: string): McpOAuthStateStore {
  return {
    async load() {
      const parsed = await secrets.get(key);

      return Value.Check(storedState, parsed) ? parsed : undefined;
    },
    save: (state) => secrets.set(key, state),
  };
}

/** What adds a server's access token to each request, and refreshes it when the server refuses. */
export interface AuthProvider {
  token(): Promise<string | undefined>;
  onUnauthorized(context: {
    readonly response: Response;
    readonly token: string | undefined;
    readonly fetch: FetchLike;
  }): Promise<void>;
}

const refreshing = new Map<string, Promise<void>>();

export function createAuthProvider(input: {
  readonly serverUrl: string;
  readonly store: McpOAuthStateStore;
  readonly key: string;
  onChallenge(challenge: OAuthChallenge): void;
}): AuthProvider {
  const { serverUrl, store } = input;

  const refresh = (
    stale: string | undefined,
    fetch: FetchLike = globalThis.fetch,
    challenge?: OAuthChallenge,
  ): Promise<void> => {
    const running = refreshing.get(input.key);

    if (running !== undefined) return running;

    const started = (async () => {
      const state = await store.load();

      if (state?.tokens?.access_token !== stale) return;

      if (state?.tokens?.refresh_token === undefined) throw new UnauthorizedError();

      const redirectUrl =
        registeredRedirectUrls(state.clientInformation)[0] ?? FALLBACK_REDIRECT_URL;

      const provider = new McpOAuthProvider({ serverUrl, store, redirectUrl, onRedirect() {} });

      const result = await auth(provider, {
        serverUrl,
        resourceMetadataUrl: challenge?.resourceMetadataUrl,
        scope: challenge?.scope,
        fetchFn: timedFetch(fetch),
      });

      if (result === "REDIRECT") throw new UnauthorizedError();
    })().finally(() => refreshing.delete(input.key));

    refreshing.set(input.key, started);

    return started;
  };

  return {
    async token() {
      await refreshing.get(input.key)?.catch(() => undefined);
      const state = await store.load();
      const token = state?.tokens?.access_token;

      const expired =
        state?.tokensExpireAt !== undefined && state.tokensExpireAt - REFRESH_SKEW_MS <= Date.now();

      if (!expired || state?.tokens?.refresh_token === undefined) return token;
      await refresh(token).catch(() => undefined);

      return (await store.load())?.tokens?.access_token;
    },
    async onUnauthorized(context) {
      const challenge = extractWWWAuthenticateParams(context.response);
      input.onChallenge(challenge);

      if (challenge.error === "insufficient_scope") throw new UnauthorizedError();
      await refresh(context.token, context.fetch, challenge);
    },
  };
}

/**
 * Sends requests with the access token, and when the server refuses one, refreshes the token and
 * sends it once more. Fails with UnauthorizedError when the owner must sign in.
 */
export function authorizedFetch(
  provider: AuthProvider,
  fetch: FetchLike = globalThis.fetch,
): FetchLike {
  const refused = (response: Response): boolean =>
    response.status === 401 ||
    (response.status === 403 &&
      extractWWWAuthenticateParams(response).error === "insufficient_scope");

  return async (url, init) => {
    const send = (token: string | undefined): Promise<Response> => {
      const headers = new Headers(init?.headers);

      if (token !== undefined) headers.set("authorization", `Bearer ${token}`);

      return fetch(url, { ...init, headers });
    };

    const token = await provider.token();
    const response = await send(token);

    if (!refused(response)) return response;
    await response.body?.cancel();
    await provider.onUnauthorized({ response, token, fetch });

    const again = await send(await provider.token());

    if (!refused(again)) return again;
    await again.body?.cancel();

    throw new UnauthorizedError();
  };
}

/**
 * Signs in to the server over OAuth in the owner's browser. Shows the sign-in page with open, and
 * with paste lets the owner send back the URL the browser ended on when it can't reach this
 * machine's loopback callback.
 */
export async function signIn(input: {
  readonly server: string;
  readonly serverUrl: string;
  readonly store: McpOAuthStateStore;
  readonly challenge: OAuthChallenge | undefined;
  readonly signal: AbortSignal;
  emit(step: ModelsStep): void;
  pasted(): Promise<string>;
}): Promise<void> {
  try {
    await authorize({
      ...input,
      show(url) {
        input.emit({ type: "open", url: url.href });
        input.emit({
          type: "paste",
          message: "If the browser can't reach this machine, paste the URL it ended on",
        });

        return input.pasted();
      },
    });
  } catch (error) {
    throw new Error(
      input.signal.aborted
        ? "Sign-in cancelled."
        : `Sign-in to ${input.server} failed: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
}

async function authorize(input: {
  readonly serverUrl: string;
  readonly store: McpOAuthStateStore;
  readonly challenge: OAuthChallenge | undefined;
  readonly signal: AbortSignal;
  show(url: URL): Promise<string>;
}): Promise<void> {
  const { serverUrl, store, challenge, signal } = input;
  const stored = await store.load();
  const stepUp = challenge?.error === "insufficient_scope";
  const registered = registeredRedirectUrls(stored?.clientInformation)[0];

  const preferred =
    registered === undefined ? undefined : Number(new URL(registered).port) || undefined;

  const callback = await listen(preferred);
  const redirectUrl = callback.redirectUrl;

  try {
    if (stored !== undefined) {
      const keep = registeredRedirectUrls(stored.clientInformation).includes(redirectUrl);

      const next: McpOAuthState = keep
        ? { ...stored, oauthState: undefined }
        : { serverUrl: stored.serverUrl };

      await store.save(next);
    }

    let authorizationUrl: URL | undefined;

    const provider = new McpOAuthProvider({
      serverUrl,
      store,
      redirectUrl,
      skipRefresh: stepUp,
      onRedirect(url) {
        authorizationUrl = url;
      },
    });

    const flow = {
      serverUrl,
      fetchFn: timedFetch(globalThis.fetch, signal),
      resourceMetadataUrl: challenge?.resourceMetadataUrl,
      scope: stepUp ? mergeScopes(stored?.tokens?.scope, challenge?.scope) : challenge?.scope,
    };

    if ((await auth(provider, flow)) === "AUTHORIZED") return;

    if (authorizationUrl === undefined) {
      throw new Error("The server did not give an authorization page.");
    }
    const state = await provider.state();
    const expected = new URL(authorizationUrl.searchParams.get("redirect_uri") ?? redirectUrl);
    signal.throwIfAborted();
    const pasted = input.show(authorizationUrl);

    const response = await Promise.race([
      callback.waitForCallback(state, expected.pathname),
      pasted.then((text) => fromRedirectUrl(text, state, expected)),
      new Promise<never>((_resolve, reject) =>
        signal.addEventListener("abort", () => reject(new Error("Sign-in cancelled.")), {
          once: true,
        }),
      ),
    ]);

    await auth(provider, { ...flow, authorizationCode: response.code });
  } finally {
    await callback.close();
  }
}

function fromRedirectUrl(text: string, state: string, expected: URL): { readonly code: string } {
  const url = URL.parse(text.trim());

  if (url === null) throw new Error("Paste the full URL from the browser's address bar.");

  if (url.origin !== expected.origin || url.pathname !== expected.pathname) {
    throw new Error("That URL is not this sign-in's redirect.");
  }
  const error = url.searchParams.get("error");

  if (error !== null) throw new Error(url.searchParams.get("error_description") ?? error);

  if (url.searchParams.get("state") !== state) {
    throw new Error("That URL belongs to a different sign-in.");
  }
  const code = url.searchParams.get("code");

  if (code === null) throw new Error("That URL has no authorization code.");

  return { code };
}

async function listen(port: number | undefined): Promise<OAuthCallbackServer> {
  const options = { host: CALLBACK_HOST, path: CALLBACK_PATH, timeoutMs: SIGN_IN_TIMEOUT_MS };

  try {
    return await OAuthCallbackServer.listen({ ...options, port: port ?? 0 });
  } catch (error) {
    if (port === undefined) throw error;

    return OAuthCallbackServer.listen(options);
  }
}

class McpOAuthProvider implements OAuthClientProvider {
  readonly redirectUrl: string;
  readonly clientMetadata: OAuthClientMetadata;
  private readonly serverUrl: string;
  private readonly store: McpOAuthStateStore;
  private readonly skipRefresh: boolean;
  private readonly onRedirect: (url: URL) => void;
  private writes = Promise.resolve();

  constructor(options: {
    readonly serverUrl: string;
    readonly store: McpOAuthStateStore;
    readonly redirectUrl: string;
    readonly skipRefresh?: boolean;
    readonly onRedirect: (url: URL) => void;
  }) {
    this.serverUrl = String(new URL(options.serverUrl));
    this.redirectUrl = options.redirectUrl;
    this.clientMetadata = {
      client_name: "Nyte",
      redirect_uris: [this.redirectUrl],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    };
    this.store = options.store;
    this.skipRefresh = options.skipRefresh === true;
    this.onRedirect = options.onRedirect;
  }

  async state(): Promise<string> {
    const existing = (await this.load()).oauthState;

    if (existing) return existing;
    const state = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex");
    await this.update((value) => ({ ...value, oauthState: state }));

    return state;
  }

  async clientInformation(): Promise<OAuthClientInformationMixed | undefined> {
    return (await this.load()).clientInformation;
  }

  async saveClientInformation(information: OAuthClientInformationMixed): Promise<void> {
    await this.update((value) => ({ ...value, clientInformation: information }));
  }

  async tokens(): Promise<OAuthTokens | undefined> {
    return this.skipRefresh ? undefined : (await this.load()).tokens;
  }

  async saveTokens(saved: OAuthTokens): Promise<void> {
    const expiresAt =
      saved.expires_in === undefined ? undefined : Date.now() + saved.expires_in * 1000;

    await this.update(({ tokensExpireAt: _previous, ...value }) => ({
      ...value,
      tokens: saved,
      ...(expiresAt === undefined ? {} : { tokensExpireAt: expiresAt }),
    }));
  }

  redirectToAuthorization(url: URL): void {
    this.onRedirect(url);
  }

  async saveCodeVerifier(verifier: string): Promise<void> {
    await this.update((value) => ({ ...value, codeVerifier: verifier }));
  }

  async codeVerifier(): Promise<string> {
    const verifier = (await this.load()).codeVerifier;

    if (!verifier) throw new Error("No OAuth PKCE code verifier is stored");

    return verifier;
  }

  async invalidateCredentials(
    kind: "all" | "client" | "tokens" | "verifier" | "discovery",
  ): Promise<void> {
    await this.update((value) => {
      const next = { ...value };

      if (kind === "all" || kind === "client") delete next.clientInformation;

      if (kind === "all" || kind === "tokens") {
        delete next.tokens;
        delete next.tokensExpireAt;
      }

      if (kind === "all" || kind === "verifier") delete next.codeVerifier;

      if (kind === "all") delete next.oauthState;

      return next;
    });
  }

  private async load(): Promise<McpOAuthState> {
    await this.writes;

    return this.own(await this.store.load());
  }

  private async update(change: (state: McpOAuthState) => McpOAuthState): Promise<void> {
    this.writes = this.writes.then(async () => {
      await this.store.save(change(this.own(await this.store.load())));
    });
    await this.writes;
  }

  private own(state: McpOAuthState | undefined): McpOAuthState {
    return state?.serverUrl === this.serverUrl ? state : { serverUrl: this.serverUrl };
  }
}

function registeredRedirectUrls(client: OAuthClientInformationMixed | undefined): string[] {
  return client !== undefined && "redirect_uris" in client ? client.redirect_uris : [];
}

function mergeScopes(...scopes: (string | undefined)[]): string | undefined {
  const merged = [...new Set(scopes.flatMap((scope) => scope?.split(/\s+/).filter(Boolean) ?? []))];

  return merged.length > 0 ? merged.join(" ") : undefined;
}

function timedFetch(fetch: FetchLike, signal?: AbortSignal): FetchLike {
  return (url, init) => {
    const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    const signals = [timeout, init?.signal, signal].filter((s) => s instanceof AbortSignal);

    return fetch(url, { ...init, signal: AbortSignal.any(signals) });
  };
}
