import { awaitCallback, pasted, pkce, REFRESH_EARLY_MS, tokens } from "./flow.ts";
import type { OAuthCredential, OAuthFlow } from "./flow.ts";

const CLIENT_ID = "9d1c250a-e61b-44d9-88ed-5944d1962f5e";

const AUTHORIZE_URL = "https://claude.ai/oauth/authorize";

const TOKEN_URL = "https://platform.claude.com/v1/oauth/token";

const CALLBACK_PORT = 53_692;

const CALLBACK_PATH = "/callback";

const LOCAL_REDIRECT = `http://localhost:${CALLBACK_PORT}${CALLBACK_PATH}`;

const COPY_REDIRECT = "https://platform.claude.com/oauth/code/callback";

const SCOPES =
  "org:create_api_key user:profile user:inference user:sessions:claude_code user:mcp_servers user:file_upload";

async function exchange(
  body: Record<string, string>,
  what: string,
  fetcher: typeof fetch,
  signal: AbortSignal,
): Promise<OAuthCredential> {
  const response = await fetcher(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ client_id: CLIENT_ID, ...body }),
    signal,
  });
  const granted = await tokens(response, what);

  return {
    type: "oauth",
    access: granted.access,
    refresh: granted.refresh,
    expires: Date.now() + granted.expiresIn * 1000 - REFRESH_EARLY_MS,
  };
}

/**
 * Claude Pro and Max, through Claude Code's own client. Anthropic's terms say a third-party tool
 * may not collect this sign-in; the owner chose to keep it. With the browser on this machine, Anthropic redirects to a loopback port
 * and the sign-in finishes by itself; with it elsewhere, Anthropic shows a code to paste back.
 */
export const claudeFlow: OAuthFlow = {
  id: "anthropic",
  name: "Claude Pro or Max",

  async login(signIn, fetcher) {
    const { verifier, challenge } = pkce();
    const callback =
      signIn.browser === "host"
        ? await awaitCallback({ port: CALLBACK_PORT, path: CALLBACK_PATH, state: verifier })
        : undefined;
    const redirect = callback === undefined ? COPY_REDIRECT : LOCAL_REDIRECT;
    const url = new URL(AUTHORIZE_URL);

    url.search = new URLSearchParams({
      code: "true",
      client_id: CLIENT_ID,
      response_type: "code",
      redirect_uri: redirect,
      scope: SCOPES,
      code_challenge: challenge,
      code_challenge_method: "S256",
      state: verifier,
    }).toString();

    try {
      signIn.show({
        type: "open",
        url: url.toString(),
        message: "Sign in to Claude in your browser.",
      });

      const typed = signIn
        .ask({
          type: "paste",
          message:
            callback === undefined
              ? "Paste the code Claude shows after you sign in."
              : "This finishes by itself once you have signed in. If it doesn't, paste the address your browser ended on.",
          placeholder: callback === undefined ? "code#state" : LOCAL_REDIRECT,
        })
        .then((input) => pasted(input));
      const got = await (callback === undefined
        ? typed
        : Promise.race([typed, callback.code.then((code) => ({ code, state: verifier }))]));

      if (got.code === undefined || got.code === "") {
        throw new Error("Nothing that looks like a code was pasted. Start the sign-in again.");
      }

      if (got.state !== undefined && got.state !== verifier) {
        throw new Error("That code belongs to another sign-in. Start the sign-in again.");
      }

      signIn.show({ type: "waiting", message: "Finishing the sign-in…" });

      return await exchange(
        {
          grant_type: "authorization_code",
          code: got.code,
          state: got.state ?? verifier,
          redirect_uri: redirect,
          code_verifier: verifier,
        },
        "The sign-in to Claude",
        fetcher,
        signIn.signal,
      );
    } finally {
      callback?.close();
    }
  },

  refresh: (credential, fetcher, signal) =>
    exchange(
      { grant_type: "refresh_token", refresh_token: credential.refresh },
      "Refreshing the Claude sign-in",
      fetcher,
      signal,
    ),
};
