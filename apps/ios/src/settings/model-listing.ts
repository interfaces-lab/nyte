import type { ModelCatalog, ModelListing, ModelOption } from "@nyte-ai/sdk/view";
import type { ModelsProvider, StoreModel } from "@nyte-ai/sdk/server";

/** A signed-in provider and its models, as Settings › Models lists them. */
export interface ProviderModels {
  readonly provider: ModelsProvider;
  readonly models: readonly ModelOption[];
}

/** The providers new chats can use, in the server's order, each with its models. */
export function providerModels(catalog: ModelCatalog): readonly ProviderModels[] {
  return catalog.providers.flatMap((provider) => {
    const models = catalog.models.filter((option) => option.provider === provider.id);

    return provider.configured && models.length > 0 ? [{ provider, models }] : [];
  });
}

/** How many of a provider's models the picker shows and how many are starred. */
export function modelSummary(models: readonly ModelOption[]): string {
  const shown = models.filter((option) => option.listing !== "hidden").length;
  const starred = models.filter((option) => option.listing === "favorite").length;
  const count =
    shown === models.length
      ? `${String(models.length)} ${models.length === 1 ? "model" : "models"}`
      : `${String(shown)} of ${String(models.length)} models shown`;

  return starred === 0 ? count : `${count} · ${String(starred)} starred`;
}

/** What Settings' Models row says: how many models are starred, else how many the picker shows. */
export function listingLabel(providers: readonly ProviderModels[]): string {
  const models = providers.flatMap((entry) => entry.models);
  const starred = models.filter((option) => option.listing === "favorite").length;

  if (starred > 0) return `${String(starred)} Starred`;

  return String(models.filter((option) => option.listing !== "hidden").length);
}

/** The `models.set_listing` call that lists a model as `listing`. */
export function listingParams(
  option: ModelOption,
  listing: ModelListing,
): { readonly model: StoreModel; readonly hidden: boolean; readonly starred: boolean } {
  return {
    model: { provider: option.provider, id: option.id },
    hidden: listing === "hidden",
    starred: listing === "favorite",
  };
}
