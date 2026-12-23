import type { StoreModel as ModelRef } from "../server/client.ts";

export const MODEL_THINKING_LEVELS = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "ultra",
  "persistent",
] as const;

export type ModelThinkingLevel = (typeof MODEL_THINKING_LEVELS)[number];

export const MODEL_MODES = ["fast", "daybreak", "ultracode"] as const;

export type ModelMode = (typeof MODEL_MODES)[number];

export interface ModelInfo {
  readonly ref: ModelRef;
  readonly variants: readonly { readonly modes: readonly ModelMode[]; readonly ref: ModelRef }[];
}

export function availableModes(info: ModelInfo): readonly ModelMode[] {
  return MODEL_MODES.filter((mode) =>
    info.variants.some((variant) => variant.modes.includes(mode)),
  );
}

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

export function selectedModes(info: ModelInfo, ref: ModelRef): readonly ModelMode[] | null {
  if (info.ref.provider === ref.provider && info.ref.id === ref.id) return [];

  return (
    info.variants.find(
      (variant) => variant.ref.provider === ref.provider && variant.ref.id === ref.id,
    )?.modes ?? null
  );
}
