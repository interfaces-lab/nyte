import { createHash } from "node:crypto";
import {
  completeMcpSignIn,
  listenForLoopbackSignIn,
  startMcpSignIn,
  waitForLoopbackSignIn,
} from "@earendil-works/pi-mcp/oauth";
import type {
  McpOAuthServerStore,
  McpOAuthState,
  OAuthChallenge,
} from "@earendil-works/pi-mcp/oauth";
import { ServerError } from "@nyte-ai/sdk/server";
import type { ModelsStep, Server } from "@nyte-ai/sdk/server";

const BLOB = "mcp-auth";
const WRITE_ATTEMPTS = 5;
export const CLIENT = { clientName: "Nyte", settings: {} };

const refreshes = new Map<string, Promise<unknown>>();

export function oauthStore(server: Server, name: string, url: string): McpOAuthServerStore {
  let refreshing = false;
  const key = `oauth:${name}:${createHash("sha256").update(url).digest("hex").slice(0, 16)}`;
  const read = async () => {
    const blob = await server.call("blobs.read", { name: BLOB });
    const held: Partial<Record<string, McpOAuthState>> = JSON.parse(blob.value ?? "{}");

    return { held, version: blob.version ?? "absent" };
  };

  return {
    load: async () => (await read()).held[key],
    async save(state) {
      for (let attempt = 1; ; attempt += 1) {
        const { held, version } = await read();

        // WARNING: the server was signed out of or removed while the provider answered.
        if (refreshing && held[key] === undefined) return;
        try {
          await server.call("blobs.write", {
            name: BLOB,
            value: JSON.stringify({ ...held, [key]: state }),
            expect: version,
          });

          return;
        } catch (error) {
          const stale = error instanceof ServerError && error.code === "conflict";

          if (!stale || attempt === WRITE_ATTEMPTS) throw error;
        }
      }
    },
    withRefreshLock(fn) {
      const refresh = async () => {
        refreshing = true;

        try {
          return await fn();
        } finally {
          refreshing = false;
        }
      };
      const run = (refreshes.get(key) ?? Promise.resolve()).catch(() => undefined).then(refresh);
      refreshes.set(key, run);
      return run;
    },
  };
}

export async function signIn(input: {
  readonly serverUrl: string;
  readonly store: McpOAuthServerStore;
  readonly challenge: OAuthChallenge | undefined;
  readonly signal: AbortSignal;
  emit(step: ModelsStep): void;
  pasted(signal: AbortSignal): Promise<string>;
}): Promise<void> {
  const { serverUrl, store, challenge, signal } = input;
  const { callback, redirectUrl } = await listenForLoopbackSignIn({ serverUrl, store, ...CLIENT });

  try {
    const flow = {
      serverUrl,
      store,
      redirectUrl,
      signal,
      ...CLIENT,
      ...(challenge && { challenge }),
    };
    const authorization = await startMcpSignIn(flow);

    if (authorization.kind === "authorized") return;
    input.emit({ type: "open", url: authorization.authorizationUrl });
    input.emit({
      type: "paste",
      message: "If the browser can't reach this machine, paste the URL it ended on",
    });
    const response = await waitForLoopbackSignIn({
      callback,
      authorization,
      promptForRedirectUrl: (prompt) => input.pasted(prompt),
      signal,
    });

    await completeMcpSignIn({ ...flow, authorization, response });
  } finally {
    await callback.close();
  }
}
