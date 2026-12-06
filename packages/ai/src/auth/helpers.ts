import { resolveConfigValue } from "./config-value.ts";
import type { ApiKeyAuth, AuthContext, OAuthAuth } from "./types.ts";

/**
 * Standard api-key auth, in Pi's order: a stored key, then the `apiKey` a
 * `models.json` gives (see `resolveConfigValue`), then the first variable in
 * `envVars` that is set. `login` prompts for a key. The check reports a
 * configured `!command` without running it.
 */
export function envApiKeyAuth(
  name: string,
  envVars: readonly string[],
  configuredKey?: string,
): ApiKeyAuth {
  const fromEnv = async (ctx: AuthContext, signal: AbortSignal) => {
    for (const envVar of envVars) {
      const value = await ctx.env(envVar);
      signal.throwIfAborted();

      if (value) return { auth: { apiKey: value }, source: envVar };
    }

    return undefined;
  };

  return {
    name,
    login: async (interaction) => {
      interaction.signal.throwIfAborted();
      const key = await interaction.prompt({ type: "secret", message: `Enter ${name}` });
      interaction.signal.throwIfAborted();

      return { type: "api_key", key };
    },
    check: async ({ ctx, credential, signal }) => {
      if (credential?.key) return { source: "stored credential", type: "api_key" };

      if (configuredKey?.startsWith("!") === true) {
        return { source: "models.json", type: "api_key" };
      }
      const configured =
        configuredKey === undefined
          ? undefined
          : await resolveConfigValue(configuredKey, ctx, signal);

      if (configured !== undefined) return { source: "models.json", type: "api_key" };
      const resolved = await fromEnv(ctx, signal);

      return resolved === undefined ? undefined : { source: resolved.source, type: "api_key" };
    },
    resolve: async ({ ctx, credential, signal }) => {
      signal.throwIfAborted();

      if (credential?.key) {
        return {
          auth: { apiKey: credential.key },
          env: credential.env,
          source: "stored credential",
        };
      }

      const configured =
        configuredKey === undefined
          ? undefined
          : await resolveConfigValue(configuredKey, ctx, signal);

      if (configured !== undefined) return { auth: { apiKey: configured }, source: "models.json" };

      return fromEnv(ctx, signal);
    },
  };
}

/**
 * Loads an OAuth flow on first login, refresh, or auth conversion.
 * Only a successful load is kept: a cached rejection would poison every later
 * login, refresh, and toAuth call for the life of the process.
 */
export function lazyOAuth(input: {
  name: string;
  isSubscription?: boolean;
  loginLabel?: string;
  load: () => Promise<OAuthAuth>;
}): OAuthAuth {
  let promise: Promise<OAuthAuth> | undefined;

  const loaded = () => {
    promise ??= input.load().catch((error: unknown) => {
      promise = undefined;
      throw error;
    });

    return promise;
  };

  return {
    name: input.name,
    isSubscription: input.isSubscription,
    loginLabel: input.loginLabel,
    login: async (interaction) => (await loaded()).login(interaction),
    refresh: async (credential, signal) => (await loaded()).refresh(credential, signal),
    toAuth: async (credential) => (await loaded()).toAuth(credential),
  };
}
