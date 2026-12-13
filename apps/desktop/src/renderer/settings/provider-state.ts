import type { ModelsProvider } from "@nyte-ai/sdk/server";
import { runsOwnLoop } from "@nyte-ai/sdk/view";

/**
 * Where the Providers page puts a provider. A harness is listed only when it is installed and is
 * always `configured`; an ACP agent is `configured` once it is signed in. An API provider with no
 * way to sign in here is `configured` whatever its key is, so that says nothing about it: it is
 * `unknown`.
 */
export type ProviderState = "connected" | "disconnected" | "unknown";

export function providerState(provider: ModelsProvider): ProviderState {
  if (!runsOwnLoop(provider.kind) && provider.sign_in.length === 0) return "unknown";

  return provider.configured ? "connected" : "disconnected";
}

export interface ProviderGroups {
  readonly connected: readonly ModelsProvider[];
  readonly unknown: readonly ModelsProvider[];
  readonly popular: readonly ModelsProvider[];
  readonly other: readonly ModelsProvider[];
  /** Agents on this computer that Nyte drives through their SDK; each signs in inside itself. */
  readonly harnesses: readonly ModelsProvider[];
  /** CLI agents Nyte talks to over the Agent Client Protocol, signed in or not. */
  readonly agents: readonly ModelsProvider[];
}

/**
 * The page's groups: the harnesses and the ACP agents each on their own, and the model providers
 * split by where they stand, popular ones in `popularIds`' order. A provider with no kind, as a
 * test engine publishes, is listed with the model providers.
 */
export function providerGroups(
  all: readonly ModelsProvider[],
  popularIds: readonly string[],
): ProviderGroups {
  const providers = all.filter((provider) => !runsOwnLoop(provider.kind));
  const disconnected = providers.filter((provider) => providerState(provider) === "disconnected");

  return {
    connected: providers.filter((provider) => providerState(provider) === "connected"),
    unknown: providers.filter((provider) => providerState(provider) === "unknown"),
    popular: popularIds.flatMap((id) => {
      const provider = disconnected.find((candidate) => candidate.id === id);

      return provider === undefined ? [] : [provider];
    }),
    other: disconnected.filter((provider) => !popularIds.includes(provider.id)),
    harnesses: all.filter((provider) => provider.kind === "harness"),
    agents: all.filter((provider) => provider.kind === "acp"),
  };
}
