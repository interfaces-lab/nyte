import type { StoreModel as ModelRef } from "../server/client.ts";

/** Every thinking level, from off to max. */
export const MODEL_THINKING_LEVELS = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const;

/** One of {@linkcode MODEL_THINKING_LEVELS}. */
export type ModelThinkingLevel = (typeof MODEL_THINKING_LEVELS)[number];

/** The switches a model can offer through its variants. */
export const MODEL_MODES = ["fast", "daybreak"] as const;

/** One of {@linkcode MODEL_MODES}. */
export type ModelMode = (typeof MODEL_MODES)[number];

/** A base model and the models that run it with switches on, as `models.watch` lists them. */
export interface ModelInfo {
  readonly ref: ModelRef;
  readonly variants: readonly { readonly modes: readonly ModelMode[]; readonly ref: ModelRef }[];
}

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
