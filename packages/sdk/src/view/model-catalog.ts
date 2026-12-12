import type { ModelsProvider, ModelsView, StoreThinking as Thinking } from "../server/client.ts";
import type { ModelInfo } from "./model-modes.ts";

/** A provider as `models.watch` lists it, with whether it is configured. */
export type ProviderStatus = ModelsProvider;

/** How the owner listed a model: shown, hidden, or starred as a favorite. */
export type ModelListing = "shown" | "hidden" | "favorite";

/** A model a picker offers, read from `models.watch` by {@linkcode toModelCatalog}. */
export interface ModelOption {
  readonly key: string;
  readonly provider: string;
  readonly agent: boolean;
  readonly id: string;
  readonly name: string;
  readonly contextWindow: number;
  readonly thinkingLevels: readonly Thinking[];
  readonly defaultThinking: Thinking;
  readonly info: ModelInfo;
  readonly listing: ModelListing;
  readonly listed: boolean;
}

/** The models a picker offers, by provider; see {@linkcode toModelCatalog}. */
export interface ModelCatalog {
  /** Whether an engine is there to list models at all. */
  readonly connected: boolean;
  readonly providers: readonly ProviderStatus[];
  readonly models: readonly ModelOption[];
}

/**
 * Reads a `models.watch` snapshot as the {@linkcode ModelCatalog} a picker shows; variants fold
 * into their base model.
 */
export function toModelCatalog(view: ModelsView): ModelCatalog {
  const listings = new Map(
    view.listings.map((entry) => [`${entry.model.provider}/${entry.model.id}`, entry]),
  );
  const models = view.providers.flatMap((provider) =>
    provider.models.flatMap((model): ModelOption[] => {
      if (model.variant !== undefined) return [];
      const key = `${provider.id}/${model.id}`;
      const listed = listings.get(key);
      const listing =
        listed?.starred === true ? "favorite" : listed?.hidden === true ? "hidden" : "shown";

      return [
        {
          key,
          provider: provider.id,
          agent: provider.agent === true,
          id: model.id,
          name: model.name,
          contextWindow: model.context_window,
          thinkingLevels: model.thinking ?? ["off"],
          defaultThinking: model.default_thinking ?? "off",
          info: {
            ref: { provider: provider.id, id: model.id },
            variants: provider.models.flatMap((variant) =>
              variant.variant?.base === model.id
                ? [{ modes: variant.variant.modes, ref: { provider: provider.id, id: variant.id } }]
                : [],
            ),
          },
          listing,
          listed: provider.configured && listed?.hidden !== true,
        },
      ];
    }),
  );

  return {
    connected: view.connected,
    providers: view.providers,
    models,
  };
}
