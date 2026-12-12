export type ProviderStatus = ModelCatalogView["providers"][number];

export interface DesktopModelOption {
  readonly key: string;
  readonly provider: string;
  readonly agent: boolean;
  readonly id: string;
  readonly name: string;
  readonly contextWindow: number;
  readonly cost: ModelInfo["cost"];
  readonly thinkingLevels: readonly Thinking[];
  readonly defaultThinking: Thinking;
  readonly info: ModelInfo;
  readonly input: ModelInfo["input"];
  readonly capabilities: ModelInfo["capabilities"];
  readonly listing: ModelListing;
  readonly listed: boolean;
}
export interface DesktopCatalog {
  readonly providers: readonly ProviderStatus[];
  readonly models: readonly DesktopModelOption[];
  readonly defaults?: { readonly model: ModelRef };
}

export function toDesktopCatalog(view: ModelCatalogView): DesktopCatalog {
  const enabled = new Set(enabledModels(view));
  const models = view.providers.flatMap((provider) =>
    provider.models.map((model): DesktopModelOption => {
      const listing = provider.listings[model.ref.id] ?? "shown";

      return {
        key: `${model.ref.provider}/${model.ref.id}`,
        provider: model.ref.provider,
        agent: provider.agent,
        id: model.ref.id,
        name: model.name,
        contextWindow: model.contextWindow,
        cost: model.cost,
        thinkingLevels: model.thinking,
        defaultThinking: model.defaultThinking,
        info: model,
        input: model.input,
        capabilities: model.capabilities,
        listing,
        listed: enabled.has(model),
      };
    }),
  );

  return {
    providers: view.providers,
    models,
    ...(view.default === null ? {} : { defaults: { model: view.default } }),
  };
}
