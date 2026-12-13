import type { ModelCatalog, ModelOption } from "@nyte-ai/sdk/view";
import type { ModelsProvider } from "@nyte-ai/sdk/server";

/** A signed-in provider and its models, as Settings › Models lists them. */
export interface ProviderModels {
  readonly provider: ModelsProvider;
  readonly models: readonly ModelOption[];
}

/**
 * A provider's name as a title says it, marking the ones Nyte doesn't call itself: a harness on
 * the host, or an agent reached over ACP.
 */
export function providerTitle(provider: ModelsProvider, separator = " · "): string {
  const kind =
    provider.kind === "harness" ? "harness" : provider.kind === "acp" ? "ACP agent" : undefined;

  return kind === undefined ? provider.name : `${provider.name}${separator}${kind}`;
}

/** The providers new chats can use, in the server's order, each with its models. */
export function providerModels(catalog: ModelCatalog): readonly ProviderModels[] {
  return catalog.providers.flatMap((provider) => {
    const models = catalog.models.filter((option) => option.provider === provider.id);

    return provider.configured && models.length > 0 ? [{ provider, models }] : [];
  });
}

/** What Settings' Models row says: how many models are starred, else how many the picker shows. */
export function listingLabel(providers: readonly ProviderModels[]): string {
  const models = providers.flatMap((entry) => entry.models);
  const starred = models.filter((option) => option.listing === "favorite").length;

  if (starred > 0) return `${String(starred)} Starred`;

  return String(models.filter((option) => option.listing !== "hidden").length);
}
