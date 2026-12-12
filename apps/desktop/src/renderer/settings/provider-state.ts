import type { ModelsProvider } from "@nyte-ai/sdk/server";

/**
 * Where the Providers page puts a provider. The old page read a credential state; `models.watch`
 * says only whether a provider is `configured`, which is always true for one with no way to sign in
 * here (an agent that signs in from its own CLI), so that one says nothing about it: it is
 * `unknown`, as a credential the old page hadn't checked was.
 */
export type ProviderState = "connected" | "disconnected" | "unknown";

export function providerState(provider: ModelsProvider): ProviderState {
  if (provider.sign_in.length === 0) return "unknown";

  return provider.configured ? "connected" : "disconnected";
}

export interface ProviderGroups {
  readonly connected: readonly ModelsProvider[];
  readonly unknown: readonly ModelsProvider[];
  readonly popular: readonly ModelsProvider[];
  readonly other: readonly ModelsProvider[];
}

/** The page's groups, as the old page split them: popular ones in `popularIds`' order. */
export function providerGroups(
  providers: readonly ModelsProvider[],
  popularIds: readonly string[],
): ProviderGroups {
  const connected = providers.filter((provider) => providerState(provider) === "connected");
  const unknown = providers.filter((provider) => providerState(provider) === "unknown");
  const disconnected = providers.filter((provider) => providerState(provider) === "disconnected");

  const popular = popularIds.flatMap((id) => {
    const provider = disconnected.find((candidate) => candidate.id === id);

    return provider === undefined ? [] : [provider];
  });

  const other = disconnected.filter((provider) => !popularIds.includes(provider.id));

  return { connected, unknown, popular, other };
}
