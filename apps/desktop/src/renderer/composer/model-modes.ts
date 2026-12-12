export const MODEL_THINKING_LEVELS = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const;

export type ThinkingLevel = Exclude<ModelThinkingLevel, "off">;

export type ModelThinkingLevel = (typeof MODEL_THINKING_LEVELS)[number];

export type ThinkingLevelMap = Partial<Record<ModelThinkingLevel, string | null>>;

export const MODEL_MODES = ["fast", "daybreak"] as const;

export type ModelMode = (typeof MODEL_MODES)[number];
/** The switches `info` offers, in `MODEL_MODES` order. */
export function availableModes(info: ModelInfo): readonly ModelMode[] {
  return MODEL_MODES.filter((mode) =>
    info.variants.some((variant) => variant.modes.includes(mode)),
  );
}

/** The model to run for `info` with `modes` on; a switch `info` doesn't offer is ignored. */
export function modelWithModes(info: ModelInfo, modes: readonly ModelMode[]): ModelRef {
  const wanted = availableModes(info).filter((mode) => modes.includes(mode));

  return (
    info.variants.find(
      (variant) =>
        variant.modes.length === wanted.length &&
        variant.modes.every((mode) => wanted.includes(mode)),
    )?.ref ?? info.ref
  );
}

/** The switches `ref` turns on when it is `info` or one of its variants, else null. */
export function selectedModes(info: ModelInfo, ref: ModelRef): readonly ModelMode[] | null {
  if (info.ref.provider === ref.provider && info.ref.id === ref.id) return [];

  return (
    info.variants.find(
      (variant) => variant.ref.provider === ref.provider && variant.ref.id === ref.id,
    )?.modes ?? null
  );
}
export function enabledModels(catalog: ModelCatalogView): readonly ModelInfo[] {
  return catalog.providers.flatMap((provider) =>
    signedIn(provider)
      ? provider.models.filter((model) => provider.listings[model.ref.id] !== "hidden")
      : [],
  );
}
function signedIn(provider: ModelCatalogView["providers"][number]): boolean {
  return provider.credential !== "missing" && provider.credential !== "failed";
}

