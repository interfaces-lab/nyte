import type {
  ModelsKind,
  ModelsModel,
  ModelsProblem,
  ModelsProvider,
  ModelsView,
  StoreModel,
  StoreThinking as Thinking,
} from "../server/client.ts";
import type { ModelInfo } from "./model-modes.ts";

/** A provider as `models.watch` lists it, with whether it is configured. */
export type ProviderStatus = ModelsProvider;

/**
 * Whether a provider of this kind answers with an agent's own loop: a harness, or an agent reached
 * over ACP. A provider with no kind, as a test engine publishes, is neither.
 */
export function runsOwnLoop(kind: ModelsKind | undefined): kind is "harness" | "acp" {
  return kind === "harness" || kind === "acp";
}

/** How the owner listed a model: shown, hidden, or starred as a favorite. */
export type ModelListing = "shown" | "hidden" | "favorite";

/** A model a picker offers, read from `models.watch` by {@linkcode toModelCatalog}. */
export interface ModelOption {
  readonly key: string;
  readonly provider: string;
  /** The engine that answers with it; absent only for a test engine's scripted provider. */
  readonly kind: ModelsKind | undefined;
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
  /** The providers the engine refused, and why. */
  readonly problems: readonly ModelsProblem[];
  /** The harnesses and ACP agents the owner switched off, by provider ID. Their models aren't listed. */
  readonly disabled: readonly string[];
  readonly models: readonly ModelOption[];
}

function modeVariants(provider: string, model: ModelsModel): ModelInfo["variants"] {
  const modes = model.modes ?? [];

  return Array.from({ length: 2 ** modes.length - 1 }, (_, set) => {
    const on = modes.filter((_mode, bit) => ((set + 1) >> bit) % 2 === 1);

    return { modes: on, ref: { provider, id: [model.id, ...on].join("-") } };
  });
}

/**
 * Reads a `models.watch` snapshot as the {@linkcode ModelCatalog} a picker shows. A model's
 * variants are each set of its modes, under its ID and theirs joined by dashes in the order it
 * lists them, such as `opus-fast-daybreak`.
 */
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
            variants: modeVariants(provider.id, model),
          },
          listing,
          listed: provider.configured && !off && savedListing?.hidden !== true,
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

/** How many of a provider's models the picker shows and how many are starred. */
export function modelSummary(models: readonly Pick<ModelOption, "listing">[]): string {
  const shown = models.filter((option) => option.listing !== "hidden").length;
  const starred = models.filter((option) => option.listing === "favorite").length;
  const count =
    shown === models.length
      ? `${String(models.length)} ${models.length === 1 ? "model" : "models"}`
      : `${String(shown)} of ${String(models.length)} models shown`;

  return starred === 0 ? count : `${count} \u00B7 ${String(starred)} starred`;
}

/** The `models.set_listing` call that lists `model` as `listing`. */
export function listingParams(
  model: StoreModel,
  listing: ModelListing,
): { readonly model: StoreModel; readonly hidden: boolean; readonly starred: boolean } {
  return { model, hidden: listing === "hidden", starred: listing === "favorite" };
}
