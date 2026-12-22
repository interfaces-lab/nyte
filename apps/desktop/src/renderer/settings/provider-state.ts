import type { ModelsProvider } from "@nyte-ai/sdk/server";
import { runsOwnLoop } from "@nyte-ai/sdk/view";

export type ProviderState = "connected" | "disconnected" | "unknown";

export function providerState(provider: ModelsProvider): ProviderState {
  if (!runsOwnLoop(provider.kind) && provider.sign_in.length === 0) return "unknown";

  return provider.configured ? "connected" : "disconnected";
}

export interface ProviderGroups {
  readonly added: readonly ModelsProvider[];
  readonly suggested: readonly ModelsProvider[];
  readonly rest: readonly ModelsProvider[];
  readonly harnesses: readonly ModelsProvider[];
  readonly agents: readonly ModelsProvider[];
}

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
