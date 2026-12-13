import { randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { awaitCallback, pasted, pkce, tokens } from "./flow.ts";
import type { OAuthCredential, OAuthFlow } from "./flow.ts";

const CLIENT_ID = "app_EMoamEEZ73f0CkXaXp7hrann";

const AUTH = "https://auth.openai.com";

const TOKEN_URL = `${AUTH}/oauth/token`;

const CALLBACK_PORT = 1455;

const CALLBACK_PATH = "/auth/callback";

const LOCAL_REDIRECT = `http://localhost:${CALLBACK_PORT}${CALLBACK_PATH}`;

const DEVICE_REDIRECT = `${AUTH}/deviceauth/callback`;

const DEVICE_PAGE = `${AUTH}/codex/device`;

const DEVICE_CODE_LIFE_MS = 15 * 60_000;

const CLAIMS = "https://api.openai.com/auth";

/** What the ChatGPT backend calls this client. */
export const ORIGINATOR = "nyte";

/** The ChatGPT account an access token belongs to, read from the token's own claims. */
export function chatgptAccount(access: string): string | undefined {
  try {
    const claims: unknown = JSON.parse(
      Buffer.from(access.split(".")[1] ?? "", "base64url").toString("utf8"),
    );
    const auth =
      typeof claims === "object" && claims !== null && CLAIMS in claims
        ? Object.getOwnPropertyDescriptor(claims, CLAIMS)?.value
        : undefined;
    const account: unknown =
      typeof auth === "object" && auth !== null && "chatgpt_account_id" in auth
        ? auth.chatgpt_account_id
        : undefined;

    return typeof account === "string" && account !== "" ? account : undefined;
  } catch {
    return undefined;
  }
}

async function exchange(
  body: Record<string, string>,
  what: string,
  fetcher: typeof fetch,
  signal: AbortSignal,
): Promise<OAuthCredential> {
  const response = await fetcher(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: CLIENT_ID, ...body }),
    signal,
  });
  const granted = await tokens(response, what);
  const accountId = chatgptAccount(granted.access);

  if (accountId === undefined) {
    throw new Error(`${what} gave a token that names no ChatGPT account.`);
  }

  return {
    type: "oauth",
    access: granted.access,
    refresh: granted.refresh,
    expires: Date.now() + granted.expiresIn * 1000,
    accountId,
  };
}

async function withBrowser(
  signIn: Parameters<OAuthFlow["login"]>[0],
  fetcher: typeof fetch,
): Promise<OAuthCredential> {
  const { verifier, challenge } = pkce();
  const state = randomBytes(16).toString("hex");
  const callback = await awaitCallback({ port: CALLBACK_PORT, path: CALLBACK_PATH, state });
  const url = new URL(`${AUTH}/oauth/authorize`);

  url.search = new URLSearchParams({
    response_type: "code",
    client_id: CLIENT_ID,
    redirect_uri: LOCAL_REDIRECT,
    scope: "openid profile email offline_access",
    code_challenge: challenge,
    code_challenge_method: "S256",
    state,
    id_token_add_organizations: "true",
    codex_cli_simplified_flow: "true",
    originator: ORIGINATOR,
  }).toString();

  try {
    signIn.show({
      type: "open",
      url: url.toString(),
      message: "Sign in to ChatGPT in your browser.",
    });

    const typed = signIn
      .ask({
        type: "paste",
        message:
          callback === undefined
            ? "After you sign in, your browser ends on an address it can't open. Paste that address here."
            : "This finishes by itself once you have signed in. If it doesn't, paste the address your browser ended on.",
        placeholder: LOCAL_REDIRECT,
      })
      .then((input) => pasted(input));
    const got = await (callback === undefined
      ? typed
      : Promise.race([typed, callback.code.then((code) => ({ code, state }))]));

    if (got.code === undefined || got.code === "") {
      throw new Error("Nothing that looks like a code was pasted. Start the sign-in again.");
    }

    if (got.state !== undefined && got.state !== state) {
      throw new Error("That address belongs to another sign-in. Start the sign-in again.");
    }

    signIn.show({ type: "waiting", message: "Finishing the sign-in…" });

    return await exchange(
      {
        grant_type: "authorization_code",
        code: got.code,
        code_verifier: verifier,
        redirect_uri: LOCAL_REDIRECT,
      },
      "The sign-in to ChatGPT",
      fetcher,
      signIn.signal,
    );
  } finally {
    callback?.close();
  }
}

function field(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null && key in value
    ? Object.getOwnPropertyDescriptor(value, key)?.value
    : undefined;
}

async function withDeviceCode(
  signIn: Parameters<OAuthFlow["login"]>[0],
  fetcher: typeof fetch,
): Promise<OAuthCredential> {
  const { signal } = signIn;
  const started = await fetcher(`${AUTH}/api/accounts/deviceauth/usercode`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ client_id: CLIENT_ID }),
    signal,
  });
  const device: unknown = started.ok ? await started.json() : undefined;
  const deviceId = field(device, "device_auth_id");
  const userCode = field(device, "user_code");
  const interval = Number(field(device, "interval"));

  if (typeof deviceId !== "string" || typeof userCode !== "string") {
    throw new Error(
      `ChatGPT didn't give a code to sign in with (${started.status}). Sign in from the computer Nyte's server runs on instead.`,
    );
  }

  signIn.show({
    type: "open",
    url: DEVICE_PAGE,
    code: userCode,
    message: "Open the page, sign in to ChatGPT and enter this code.",
  });

  const deadline = Date.now() + DEVICE_CODE_LIFE_MS;
  let waitMs = Number.isFinite(interval) && interval > 0 ? interval * 1000 : 5000;

  while (Date.now() < deadline) {
    await sleep(waitMs, undefined, { signal });
    const polled = await fetcher(`${AUTH}/api/accounts/deviceauth/token`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ device_auth_id: deviceId, user_code: userCode }),
      signal,
    });

    if (polled.ok) {
      const granted: unknown = await polled.json();
      const code = field(granted, "authorization_code");
      const verifier = field(granted, "code_verifier");

      if (typeof code !== "string" || typeof verifier !== "string") {
        throw new Error("ChatGPT answered the code with something Nyte can't read.");
      }

      return exchange(
        {
          grant_type: "authorization_code",
          code,
          code_verifier: verifier,
          redirect_uri: DEVICE_REDIRECT,
        },
        "The sign-in to ChatGPT",
        fetcher,
        signal,
      );
    }

    const refused: unknown = await polled.json().catch(() => undefined);
    const error = field(refused, "error");
    const why = typeof error === "string" ? error : field(error, "code");

    if (why === "slow_down") waitMs += 5000;
    else if (
      polled.status !== 403 &&
      polled.status !== 404 &&
      why !== "deviceauth_authorization_pending"
    ) {
      throw new Error(`ChatGPT refused the code (${polled.status}).`);
    }
  }

  throw new Error("The code ran out before it was entered. Start the sign-in again.");
}

/**
 * ChatGPT Plus and Pro, through the sign-in Codex uses. With the browser on this machine OpenAI
 * redirects to a loopback port; with it elsewhere the owner enters a code on OpenAI's page.
 */
export const chatgptFlow: OAuthFlow = {
  id: "chatgpt",
  name: "ChatGPT Plus or Pro",

  login: (signIn, fetcher) =>
    signIn.browser === "host" ? withBrowser(signIn, fetcher) : withDeviceCode(signIn, fetcher),

  refresh: (credential, fetcher, signal) =>
    exchange(
      { grant_type: "refresh_token", refresh_token: credential.refresh },
      "Refreshing the ChatGPT sign-in",
      fetcher,
      signal,
    ),
};
