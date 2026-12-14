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
  /**
   * The model providers the owner has: signed in here, or set up outside Nyte by a key in the
   * environment or in models.json.
   */
  readonly added: readonly ModelsProvider[];
  /** The model providers that can be added and are worth offering first, in the order given. */
  readonly suggested: readonly ModelsProvider[];
  /** Every other model provider that can be added, by name. */
  readonly rest: readonly ModelsProvider[];
  /** Agents on this computer that Nyte drives through their SDK; each signs in inside itself. */
  readonly harnesses: readonly ModelsProvider[];
  /** CLI agents Nyte talks to over the Agent Client Protocol, signed in or not. */
  readonly agents: readonly ModelsProvider[];
}

/**
 * The page's groups: the harnesses and the ACP agents each on their own, the model providers the
 * owner has, and the ones Add Provider offers, the suggested ones in `suggestedIds`' order. A
 * provider with no kind, as a test engine publishes, is listed with the model providers.
 */
export function providerGroups(
  all: readonly ModelsProvider[],
  suggestedIds: readonly string[],
): ProviderGroups {
  const providers = all.filter((provider) => !runsOwnLoop(provider.kind));
  const addable = providers.filter((provider) => providerState(provider) === "disconnected");

  return {
    added: providers.filter((provider) => providerState(provider) !== "disconnected"),
    suggested: suggestedIds.flatMap((id) => addable.filter((provider) => provider.id === id)),
    rest: addable
      .filter((provider) => !suggestedIds.includes(provider.id))
      .toSorted((left, right) => left.name.localeCompare(right.name)),
    harnesses: all.filter((provider) => provider.kind === "harness"),
    agents: all.filter((provider) => provider.kind === "acp"),
  };
}
