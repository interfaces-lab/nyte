import type {
  ModelsKind,
  ModelsModel,
  ModelsProblem,
  ModelsProvider,
  ModelsView,
  StoreModel,
  StoreThinking as Thinking,
} from "../server/client.ts";
import type { ModelInfo, ModelMode } from "./model-modes.ts";

export type ProviderStatus = ModelsProvider;

export function runsOwnLoop(kind: ModelsKind | undefined): kind is "harness" | "acp" {
  return kind === "harness" || kind === "acp";
}

export type ModelListing = "shown" | "hidden" | "favorite";

export interface ModelOption {
  readonly key: string;
  readonly provider: string;
  readonly kind: ModelsKind | undefined;
  readonly id: string;
  readonly name: string;
  readonly contextWindow: number;
  readonly thinkingLevels: readonly Thinking[];
  readonly defaultThinking: Thinking;
  readonly info: ModelInfo;
  readonly listing: ModelListing;
  readonly listed: boolean;
  readonly status?: string;
}

export interface ModelCatalog {
  readonly connected: boolean;
  readonly providers: readonly ProviderStatus[];
  readonly problems: readonly ModelsProblem[];
  readonly disabled: readonly string[];
  readonly models: readonly ModelOption[];
}

export function modelVariants(provider: string, model: ModelsModel): ModelInfo["variants"] {
  const modes = model.modes ?? [];

  return Array.from({ length: 2 ** modes.length - 1 }, (_, set) => {
    const on = modes.filter((_mode, bit) => ((set + 1) >> bit) % 2 === 1);

    return { modes: on, ref: { provider, id: [model.id, ...on].join("-") } };
  });
}

export function findModel(
  view: Pick<ModelsView, "providers"> | undefined,
  ref: StoreModel | undefined,
): { readonly model: ModelsModel; readonly modes: readonly ModelMode[] } | undefined {
  if (ref === undefined) return undefined;
  const models = view?.providers.find((provider) => provider.id === ref.provider)?.models ?? [];
  const exact = models.find((model) => model.id === ref.id);

  if (exact !== undefined) return { model: exact, modes: [] };
  for (const model of models) {
    const variant = modelVariants(ref.provider, model).find((each) => each.ref.id === ref.id);

    if (variant !== undefined) return { model, modes: variant.modes };
  }

  return undefined;
}

export function toModelCatalog(view: ModelsView): ModelCatalog {
  const listings = new Map(
    view.listings.map((entry) => [`${entry.model.provider}/${entry.model.id}`, entry]),
  );
  const models = view.providers.flatMap((provider) => {
    const off = view.disabled.includes(provider.id);

    return provider.models.flatMap((model): ModelOption[] => {
      const key = `${provider.id}/${model.id}`;
      const savedListing = listings.get(key);
      const listing =
        savedListing?.starred === true
          ? "favorite"
          : savedListing?.hidden === true
            ? "hidden"
            : "shown";

      return [
        {
          key,
          provider: provider.id,
          kind: provider.kind,
          id: model.id,
          name: model.name,
          contextWindow: model.context_window ?? 0,
          thinkingLevels: model.thinking ?? ["off"],
          defaultThinking: model.default_thinking ?? "off",
          info: {
            ref: { provider: provider.id, id: model.id },
            variants: modelVariants(provider.id, model),
          },
          listing,
          listed: provider.configured && !off && savedListing?.hidden !== true,
          ...(model.status === undefined ? {} : { status: model.status }),
        },
      ];
    });
  });

  return {
    connected: view.connected,
    providers: view.providers,
    problems: view.problems ?? [],
    disabled: view.disabled,
    models,
  };
}

export function modelSummary(models: readonly Pick<ModelOption, "listing">[]): string {
  const shown = models.filter((option) => option.listing !== "hidden").length;
  const starred = models.filter((option) => option.listing === "favorite").length;
  const count =
    shown === models.length
      ? `${String(models.length)} ${models.length === 1 ? "model" : "models"}`
      : `${String(shown)} of ${String(models.length)} models shown`;

  return starred === 0 ? count : `${count} \u00B7 ${String(starred)} starred`;
}

export function listingParams(
  model: StoreModel,
  listing: ModelListing,
): { readonly model: StoreModel; readonly hidden: boolean; readonly starred: boolean } {
  return { model, hidden: listing === "hidden", starred: listing === "favorite" };
}
