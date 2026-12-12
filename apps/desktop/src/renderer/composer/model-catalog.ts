import type {
  ModelsProvider,
  ModelsView,
  StoreModel as ModelRef,
  StoreThinking as Thinking,
} from "@nyte-ai/sdk/server";
import { enabledModels } from "./model-modes.ts";
import type { ModelInfo } from "./model-modes.ts";

export type ProviderStatus = ModelsProvider;

export type ModelListing = "shown" | "hidden" | "favorite";

export interface DesktopModelOption {
  readonly key: string;
  readonly provider: string;
  readonly agent: boolean;
  readonly id: string;
  readonly name: string;
  readonly contextWindow: number;
  readonly thinkingLevels: readonly Thinking[];
  readonly defaultThinking: Thinking;
  readonly info: ModelInfo;
  readonly capabilities: { readonly steer: boolean };
  readonly listing: ModelListing;
  readonly listed: boolean;
}

export interface DesktopCatalog {
  /** Whether an engine is there to list models at all. */
  readonly connected: boolean;
  readonly providers: readonly ProviderStatus[];
  readonly models: readonly DesktopModelOption[];
  readonly defaults?: { readonly model: ModelRef };
}

export function toDesktopCatalog(view: ModelsView): DesktopCatalog {
  const enabled = enabledModels(view);
  const listings = new Map(
    view.listings.map((entry) => [`${entry.model.provider}/${entry.model.id}`, entry]),
  );
  const models = view.providers.flatMap((provider) =>
    provider.models.flatMap((model): DesktopModelOption[] => {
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
          capabilities: { steer: model.steer !== false },
          listing,
          listed: enabled.has(key),
        },
      ];
    }),
  );

  return {
    connected: view.connected,
    providers: view.providers,
    models,
    ...(view.default.model === undefined ? {} : { defaults: { model: view.default.model } }),
  };
}
