import type { CatalogOptions, Model } from "./catalog.ts";
import { pickerGroups } from "./groups.ts";

export type PickerState = {
  readonly models: readonly Model[];
  readonly options: CatalogOptions;
  readonly query: string;
};

/** Draws the picker as lines of text. */
export function pickerLines(state: PickerState): readonly string[] {
  const groups = pickerGroups(state.models, state.options, state.query);
  if (groups.length === 0) return ["No models available"];
  return groups.flatMap((group) => [
    group.provider,
    ...group.models.map((model) => `  ${model.name}`),
  ]);
}

/** Says how long the picker shows its spinner before an error. */
export function spinnerLimit(state: PickerState): string {
  return `${state.options.wait / 1000} s`;
}
