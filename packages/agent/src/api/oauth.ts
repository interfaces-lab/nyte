import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import type { ModelsLimits, ModelsWindow } from "@nyte-ai/sdk/server";
import type { SignIn } from "../providers/provider.ts";
import { list, nonEmpty, num, parseJson, record, str } from "../read.ts";
import type { Json } from "../read.ts";
import type { Credential } from "./accounts.ts";
import { OPENAI_ORIGINATOR } from "./types.ts";

export type OAuthCredential = Extract<Credential, { type: "oauth" }>;

export interface OAuthFlow {
  readonly id: string;
  readonly name: string;
  login(signIn: SignIn, fetcher: typeof fetch): Promise<OAuthCredential>;
  refresh(
    credential: OAuthCredential,
    fetcher: typeof fetch,
    signal: AbortSignal,
  ): Promise<OAuthCredential>;
  limits(
    baseUrl: string,
    credential: OAuthCredential,
    fetcher: typeof fetch,
    signal: AbortSignal,
  ): Promise<ModelsLimits | undefined>;
}

interface TokenEndpoint {
  readonly url: string;
  readonly clientId: string;
  readonly format: "json" | "form";
  readonly expiryBufferMs?: number;
  readonly extractAccountId?: (accessToken: string) => string | undefined;
}

const TOKEN_EXPIRY_BUFFER_MS = 5 * 60_000;
const LIMITS_TIMEOUT_MS = 10_000;
const FIVE_HOURS_MINUTES = 5 * 60;
const WEEK_MINUTES = 7 * 24 * 60;

const CLAUDE_CLIENT_ID = "9d1c250a-e61b-44d9-88ed-5944d1962f5e";
const CLAUDE_AUTHORIZE_URL = "https://claude.ai/oauth/authorize";
const CLAUDE_TOKEN_URL = "https://platform.claude.com/v1/oauth/token";
const CLAUDE_CALLBACK_PORT = 53_692;
const CLAUDE_CALLBACK_PATH = "/callback";
const CLAUDE_COPY_REDIRECT_URI = "https://platform.claude.com/oauth/code/callback";
const CLAUDE_SCOPES =
  "org:create_api_key user:profile user:inference user:sessions:claude_code user:mcp_servers user:file_upload";

const CHATGPT_CLIENT_ID = "app_EMoamEEZ73f0CkXaXp7hrann";
const CHATGPT_AUTH_BASE_URL = "https://auth.openai.com";
const CHATGPT_TOKEN_URL = `${CHATGPT_AUTH_BASE_URL}/oauth/token`;
const CHATGPT_CALLBACK_PORT = 1455;
const CHATGPT_CALLBACK_PATH = "/auth/callback";
const CHATGPT_DEVICE_REDIRECT_URI = `${CHATGPT_AUTH_BASE_URL}/deviceauth/callback`;
const CHATGPT_DEVICE_PAGE_URL = `${CHATGPT_AUTH_BASE_URL}/codex/device`;
const CHATGPT_DEVICE_TTL_MS = 15 * 60_000;
const CHATGPT_CLAIMS_NAMESPACE = "https://api.openai.com/auth";

function extractChatgptAccountId(accessToken: string): string | undefined {
  try {
    const claims = parseJson(
      Buffer.from(accessToken.split(".")[1] ?? "", "base64url").toString("utf8"),
    );
    return nonEmpty(record(claims?.[CHATGPT_CLAIMS_NAMESPACE])?.["chatgpt_account_id"]);
  } catch {
    return undefined;
  }
}

const CLAUDE_TOKEN_ENDPOINT: TokenEndpoint = {
  url: CLAUDE_TOKEN_URL,
  clientId: CLAUDE_CLIENT_ID,
  format: "json",
  expiryBufferMs: TOKEN_EXPIRY_BUFFER_MS,
};

const CHATGPT_TOKEN_ENDPOINT: TokenEndpoint = {
  url: CHATGPT_TOKEN_URL,
  clientId: CHATGPT_CLIENT_ID,
  format: "form",
  extractAccountId: extractChatgptAccountId,
};

function parsePastedCallback(input: string): { readonly code?: string; readonly state?: string } {
  const trimmed = input.trim();
  if (trimmed === "") return {};
  try {
    const url = new URL(trimmed);
    return {
      code: url.searchParams.get("code") ?? undefined,
      state: url.searchParams.get("state") ?? undefined,
    };
  } catch {}
  if (trimmed.includes("#")) {
    const [code, state] = trimmed.split("#", 2);
    return { code, state };
  }
  if (trimmed.includes("code=")) {
    const params = new URLSearchParams(trimmed);
    return { code: params.get("code") ?? undefined, state: params.get("state") ?? undefined };
  }
  return { code: trimmed };
}

function renderCallbackPage(title: string, body: string): string {
  return `<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font:16px system-ui;display:grid;place-items:center;height:100vh;margin:0"><main style="text-align:center"><h1 style="font-size:20px">${title}</h1><p>${body}</p></main></body>`;
}

function startLocalCallbackServer(port: number, callbackPath: string, expectedState: string) {
  const code = Promise.withResolvers<string>();
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", `http://localhost:${port}`);
    const receivedCode = url.searchParams.get("code");
    response.setHeader("content-type", "text/html; charset=utf-8");
    if (url.pathname !== callbackPath) {
      response
        .writeHead(404)
        .end(renderCallbackPage("Not found", "This address only finishes a sign-in."));
    } else if (url.searchParams.get("state") !== expectedState || receivedCode === null) {
      response
        .writeHead(400)
        .end(
          renderCallbackPage(
            "Sign-in not finished",
            "This page doesn't belong to the sign-in Nyte started. Start it again from Nyte.",
          ),
        );
    } else {
      response
        .writeHead(200)
        .end(renderCallbackPage("Signed in", "You can close this tab and go back to Nyte."));
      code.resolve(receivedCode);
    }
  });
  return new Promise<
    { readonly code: Promise<string>; readonly port: number; close(): void } | undefined
  >((resolve) => {
    server.once("error", () => resolve(undefined));
    server.listen(port, "127.0.0.1", () => {
      const address = server.address();
      resolve({
        code: code.promise,
        port: typeof address === "object" && address !== null ? address.port : port,
        close() {
          server.close();
          server.closeAllConnections();
        },
      });
    });
  });
}

async function exchangeToken(
  endpoint: TokenEndpoint,
  body: Record<string, string>,
  actionLabel: string,
  fetcher: typeof fetch,
  signal: AbortSignal,
): Promise<OAuthCredential> {
  const payload = { client_id: endpoint.clientId, ...body };
  const response = await fetcher(endpoint.url, {
    method: "POST",
    headers:
      endpoint.format === "json"
        ? { "content-type": "application/json", accept: "application/json" }
        : { "content-type": "application/x-www-form-urlencoded" },
    body: endpoint.format === "json" ? JSON.stringify(payload) : new URLSearchParams(payload),
    signal,
  });
  const parsed = parseJson(await response.text());
  const access = str(parsed?.["access_token"]);
  const refresh = str(parsed?.["refresh_token"]);
  if (!response.ok || access === undefined || refresh === undefined) {
    const detail =
      str(parsed?.["error_description"]) ??
      str(record(parsed?.["error"])?.["message"]) ??
      str(parsed?.["error"]);
    throw new Error(
      `${actionLabel} was refused (${response.status})${detail ? `: ${detail}` : ""}.`,
    );
  }
  const accountId = endpoint.extractAccountId?.(access);
  if (endpoint.extractAccountId !== undefined && accountId === undefined) {
    throw new Error(`${actionLabel} gave a token that names no ChatGPT account.`);
  }
  return {
    type: "oauth",
    access,
    refresh,
    expires:
      Date.now() + (num(parsed?.["expires_in"]) ?? 3600) * 1000 - (endpoint.expiryBufferMs ?? 0),
    ...(accountId === undefined ? {} : { accountId }),
  };
}

async function browserLogin(options: {
  readonly signIn: SignIn;
  readonly fetcher: typeof fetch;
  readonly endpoint: TokenEndpoint;
  readonly authorizeUrl: string;
  readonly scope: string;
  readonly extraAuthorizeParams?: Readonly<Record<string, string>>;
  readonly port: number;
  readonly callbackPath: string;
  readonly tryLocalCallback: boolean;
  readonly anyLoopbackPort?: boolean;
  readonly fallbackRedirectUri?: string;
  readonly fallbackPlaceholder?: string;
  readonly randomState?: boolean;
  readonly includeStateInExchange?: boolean;
  readonly exchangeLabel: string;
  readonly openMessage: string;
  readonly pasteFallback: string;
  readonly wrongStateMessage: string;
}): Promise<OAuthCredential> {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const state = options.randomState === true ? randomBytes(16).toString("hex") : verifier;
  const callbackServer = options.tryLocalCallback
    ? ((await startLocalCallbackServer(options.port, options.callbackPath, state)) ??
      (options.anyLoopbackPort === true
        ? await startLocalCallbackServer(0, options.callbackPath, state)
        : undefined))
    : undefined;
  const localRedirectUri = `http://localhost:${callbackServer?.port ?? options.port}${options.callbackPath}`;
  const hasCallback = callbackServer !== undefined;
  const redirectUri = hasCallback
    ? localRedirectUri
    : (options.fallbackRedirectUri ?? localRedirectUri);
  try {
    const authorizeParams = new URLSearchParams({
      ...options.extraAuthorizeParams,
      response_type: "code",
      client_id: options.endpoint.clientId,
      redirect_uri: redirectUri,
      scope: options.scope,
      code_challenge: challenge,
      code_challenge_method: "S256",
      state,
    });
    options.signIn.show({
      type: "open",
      url: `${options.authorizeUrl}?${authorizeParams.toString()}`,
      message: options.openMessage,
    });
    const pastedResult = options.signIn
      .ask({
        type: "paste",
        message: hasCallback
          ? "This finishes by itself once you have signed in. If it doesn't, paste the address your browser ended on."
          : options.pasteFallback,
        placeholder: hasCallback
          ? localRedirectUri
          : (options.fallbackPlaceholder ?? localRedirectUri),
      })
      .then((input) => parsePastedCallback(input));
    const received = await (callbackServer === undefined
      ? pastedResult
      : Promise.race([pastedResult, callbackServer.code.then((code) => ({ code, state }))]));
    if (received.code === undefined || received.code === "") {
      throw new Error("Nothing that looks like a code was pasted. Start the sign-in again.");
    }
    if (received.state !== undefined && received.state !== state) {
      throw new Error(options.wrongStateMessage);
    }
    options.signIn.show({ type: "waiting", message: "Finishing the sign-in…" });
    return await exchangeToken(
      options.endpoint,
      {
        grant_type: "authorization_code",
        code: received.code,
        redirect_uri: redirectUri,
        code_verifier: verifier,
        ...(options.includeStateInExchange === true ? { state: received.state ?? state } : {}),
      },
      options.exchangeLabel,
      options.fetcher,
      options.signIn.signal,
    );
  } finally {
    callbackServer?.close();
  }
}

function parseResetTimestamp(value: unknown): number | undefined {
  if (typeof value === "number") return value < 1_000_000_000_000 ? value * 1000 : value;
  const parsed = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : undefined;
}

async function fetchUsageJson(
  url: string,
  headers: Record<string, string>,
  fetcher: typeof fetch,
  signal: AbortSignal,
): Promise<Json | undefined> {
  const response = await fetcher(url, {
    headers: { accept: "application/json", ...headers },
    signal: AbortSignal.any([signal, AbortSignal.timeout(LIMITS_TIMEOUT_MS)]),
  });
  return response.ok ? record(await response.json()) : undefined;
}

async function pollDeviceAuthorization(
  deviceId: string,
  userCode: string,
  initialIntervalSeconds: number,
  fetcher: typeof fetch,
  signal: AbortSignal,
): Promise<{ readonly code: string; readonly verifier: string }> {
  const deadline = Date.now() + CHATGPT_DEVICE_TTL_MS;
  let waitMs =
    Number.isFinite(initialIntervalSeconds) && initialIntervalSeconds > 0
      ? initialIntervalSeconds * 1000
      : 5000;
  while (Date.now() < deadline) {
    await sleep(waitMs, undefined, { signal });
    const response = await fetcher(`${CHATGPT_AUTH_BASE_URL}/api/accounts/deviceauth/token`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ device_auth_id: deviceId, user_code: userCode }),
      signal,
    });
    if (response.ok) {
      const granted = record(await response.json());
      const code = str(granted?.["authorization_code"]);
      const verifier = str(granted?.["code_verifier"]);
      if (code === undefined || verifier === undefined) {
        throw new Error("ChatGPT answered the code with something Nyte can't read.");
      }
      return { code, verifier };
    }
    const refused = record(await response.json().catch(() => undefined));
    const error = refused?.["error"];
    const reason = str(error) ?? str(record(error)?.["code"]);
    if (reason === "slow_down") {
      waitMs += 5000;
    } else if (
      response.status !== 403 &&
      response.status !== 404 &&
      reason !== "deviceauth_authorization_pending"
    ) {
      throw new Error(`ChatGPT refused the code (${response.status}).`);
    }
  }
  throw new Error("The code ran out before it was entered. Start the sign-in again.");
}

async function chatgptDeviceLogin(signIn: SignIn, fetcher: typeof fetch): Promise<OAuthCredential> {
  const { signal } = signIn;
  const started = await fetcher(`${CHATGPT_AUTH_BASE_URL}/api/accounts/deviceauth/usercode`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ client_id: CHATGPT_CLIENT_ID }),
    signal,
  });
  const device = started.ok ? record(await started.json()) : undefined;
  const deviceId = str(device?.["device_auth_id"]);
  const userCode = str(device?.["user_code"]);
  if (deviceId === undefined || userCode === undefined) {
    throw new Error(
      `ChatGPT didn't give a code to sign in with (${started.status}). Sign in from the computer Nyte's server runs on instead.`,
    );
  }
  signIn.show({
    type: "open",
    url: CHATGPT_DEVICE_PAGE_URL,
    code: userCode,
    message: "Open the page, sign in to ChatGPT and enter this code.",
  });
  const { code, verifier } = await pollDeviceAuthorization(
    deviceId,
    userCode,
    Number(device?.["interval"]),
    fetcher,
    signal,
  );
  return exchangeToken(
    CHATGPT_TOKEN_ENDPOINT,
    {
      grant_type: "authorization_code",
      code,
      code_verifier: verifier,
      redirect_uri: CHATGPT_DEVICE_REDIRECT_URI,
    },
    "The sign-in to ChatGPT",
    fetcher,
    signal,
  );
}

function formatDurationLabel(minutes: number): string {
  if (minutes === WEEK_MINUTES) return "Weekly";
  if (minutes % (24 * 60) === 0) return `${minutes / (24 * 60)}-day`;
  if (minutes % 60 === 0) return `${minutes / 60}-hour`;
  return `${Math.round(minutes)}-minute`;
}

const claudeFlow: OAuthFlow = {
  id: "anthropic",
  name: "Claude Pro or Max",
  login: (signIn, fetcher) =>
    browserLogin({
      signIn,
      fetcher,
      endpoint: CLAUDE_TOKEN_ENDPOINT,
      authorizeUrl: CLAUDE_AUTHORIZE_URL,
      scope: CLAUDE_SCOPES,
      extraAuthorizeParams: { code: "true" },
      port: CLAUDE_CALLBACK_PORT,
      callbackPath: CLAUDE_CALLBACK_PATH,
      tryLocalCallback: signIn.browser === "host",
      anyLoopbackPort: true,
      fallbackRedirectUri: CLAUDE_COPY_REDIRECT_URI,
      fallbackPlaceholder: "code#state",
      includeStateInExchange: true,
      exchangeLabel: "The sign-in to Claude",
      openMessage: "Sign in to Claude in your browser.",
      pasteFallback: "Paste the code Claude shows after you sign in.",
      wrongStateMessage: "That code belongs to another sign-in. Start the sign-in again.",
    }),
  refresh: (credential, fetcher, signal) =>
    exchangeToken(
      CLAUDE_TOKEN_ENDPOINT,
      { grant_type: "refresh_token", refresh_token: credential.refresh },
      "Refreshing the Claude sign-in",
      fetcher,
      signal,
    ),
  async limits(baseUrl, credential, fetcher, signal) {
    const origin = baseUrl.replace(/\/+$/u, "").replace(/\/v1$/u, "");
    const usage = await fetchUsageJson(
      `${origin}/api/oauth/usage`,
      { authorization: `Bearer ${credential.access}`, "anthropic-beta": "oauth-2025-04-20" },
      fetcher,
      signal,
    );
    if (usage === undefined) return undefined;
    const windows: ModelsWindow[] = [];
    for (const [id, label, minutes] of [
      ["five_hour", "5-hour", FIVE_HOURS_MINUTES],
      ["seven_day", "Weekly", WEEK_MINUTES],
      ["seven_day_sonnet", "Sonnet weekly", WEEK_MINUTES],
      ["seven_day_opus", "Opus weekly", WEEK_MINUTES],
    ] as const) {
      const window = record(usage[id]);
      const used = num(window?.["utilization"]);
      if (used !== undefined) {
        windows.push({
          id,
          label,
          used_percent: used,
          resets_at: parseResetTimestamp(window?.["resets_at"]),
          window_minutes: minutes,
        });
      }
    }
    for (const entry of list(usage["limits"])) {
      const window = record(entry);
      const name = str(record(record(window?.["scope"])?.["model"])?.["display_name"])?.trim();
      const used = num(window?.["percent"]);
      if (window?.["kind"] === "weekly_scoped" && name && used !== undefined) {
        windows.push({
          id: `seven_day_${name}`,
          label: `${name} weekly`,
          used_percent: used,
          resets_at: parseResetTimestamp(window["resets_at"]),
          window_minutes: WEEK_MINUTES,
        });
      }
    }
    return windows.length === 0 ? undefined : { windows, observed_at: Date.now() };
  },
};

const chatgptFlow: OAuthFlow = {
  id: "chatgpt",
  name: "ChatGPT Plus or Pro",
  login: (signIn, fetcher) =>
    signIn.browser === "host"
      ? browserLogin({
          signIn,
          fetcher,
          endpoint: CHATGPT_TOKEN_ENDPOINT,
          authorizeUrl: `${CHATGPT_AUTH_BASE_URL}/oauth/authorize`,
          scope: "openid profile email offline_access",
          extraAuthorizeParams: {
            id_token_add_organizations: "true",
            codex_cli_simplified_flow: "true",
            originator: OPENAI_ORIGINATOR,
          },
          port: CHATGPT_CALLBACK_PORT,
          callbackPath: CHATGPT_CALLBACK_PATH,
          tryLocalCallback: true,
          randomState: true,
          exchangeLabel: "The sign-in to ChatGPT",
          openMessage: "Sign in to ChatGPT in your browser.",
          pasteFallback:
            "After you sign in, your browser ends on an address it can't open. Paste that address here.",
          wrongStateMessage: "That address belongs to another sign-in. Start the sign-in again.",
        })
      : chatgptDeviceLogin(signIn, fetcher),
  refresh: (credential, fetcher, signal) =>
    exchangeToken(
      CHATGPT_TOKEN_ENDPOINT,
      { grant_type: "refresh_token", refresh_token: credential.refresh },
      "Refreshing the ChatGPT sign-in",
      fetcher,
      signal,
    ),
  async limits(baseUrl, credential, fetcher, signal) {
    const origin = baseUrl.replace(/\/+$/u, "").replace(/\/codex$/u, "");
    const usage = await fetchUsageJson(
      `${origin}/wham/usage`,
      {
        authorization: `Bearer ${credential.access}`,
        "chatgpt-account-id": credential.accountId ?? "",
        originator: OPENAI_ORIGINATOR,
      },
      fetcher,
      signal,
    );
    if (usage === undefined) return undefined;
    const rateLimit = record(usage["rate_limit"]);
    const windows: ModelsWindow[] = [];
    for (const [fallback, key] of [
      ["primary", "primary_window"],
      ["secondary", "secondary_window"],
    ] as const) {
      const window = record(rateLimit?.[key]);
      const used = num(window?.["used_percent"]);
      const seconds = num(window?.["limit_window_seconds"]);
      const minutes = seconds === undefined ? undefined : seconds / 60;
      if (used === undefined) continue;
      windows.push({
        id:
          minutes === FIVE_HOURS_MINUTES
            ? "five_hour"
            : minutes === WEEK_MINUTES
              ? "seven_day"
              : fallback,
        label:
          minutes === undefined
            ? fallback === "primary"
              ? "Primary"
              : "Secondary"
            : formatDurationLabel(minutes),
        used_percent: used,
        resets_at: parseResetTimestamp(window?.["reset_at"]),
        window_minutes: minutes,
      });
    }
    return windows.length === 0
      ? undefined
      : { plan: str(usage["plan_type"]), windows, observed_at: Date.now() };
  },
};

export const OAUTH_FLOWS_BY_ID: ReadonlyMap<string, OAuthFlow> = new Map(
  [claudeFlow, chatgptFlow].map((flow) => [flow.id, flow]),
);
