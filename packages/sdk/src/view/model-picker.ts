import type {
  ModelsProvider,
  StoreDefault,
  StoreModel as ModelRef,
  StoreThinking as Thinking,
} from "../server/client.ts";
import type { ModelCatalog, ModelOption, ProviderStatus } from "./model-catalog.ts";
import {
  availableModes,
  MODEL_MODES,
  MODEL_THINKING_LEVELS,
  modelWithModes,
  selectedModes,
} from "./model-modes.ts";
import type { ModelMode, ModelThinkingLevel } from "./model-modes.ts";

/** A chat's model as the picker shows it: the option, its switches and the thinking level. */
export interface SessionModel {
  readonly option: ModelOption | undefined;
  readonly modes: readonly ModelMode[];
  readonly thinking: Thinking | undefined;
}

/** The model and thinking a chat runs with, as {@linkcode sessionModel} reads them. */
export interface ModelChoice {
  readonly model: ModelRef | undefined;
  readonly thinking: Thinking | undefined;
}

/**
 * What a chat runs: its own model, else the server's default model, whose thinking applies unless
 * the chat set its own.
 */
export function chatModelChoice(
  defaults: StoreDefault | undefined,
  chat: { readonly model?: ModelRef | undefined; readonly thinking?: Thinking | undefined },
): ModelChoice {
  return chat.model === undefined
    ? { model: defaults?.model, thinking: chat.thinking ?? defaults?.thinking }
    : { model: chat.model, thinking: chat.thinking };
}

/** Finds a chat's model in the catalog, with the switches its variant turns on. */
export function sessionModel(
  catalog: Pick<ModelCatalog, "models"> | undefined,
  choice: ModelChoice | undefined,
): SessionModel {
  const model = choice?.model;
  const thinking = choice?.thinking;

  if (model !== undefined) {
    for (const option of catalog?.models ?? []) {
      const modes = selectedModes(option.info, model);

      if (modes !== null) return { option, modes, thinking };
    }
  }

  return { option: undefined, modes: [], thinking };
}

/** The model to run for an option with `modes` on. */
export function modelRefFor(option: ModelOption, modes: readonly ModelMode[]): ModelRef {
  return modelWithModes(option.info, modes);
}

/** The name each {@linkcode ModelMode} shows as. */
export const MODE_LABELS: Readonly<Record<ModelMode, string>> = {
  fast: "Fast",
  daybreak: "Daybreak",
};

/** The switches in `requested` that `option` offers, in `MODEL_MODES` order. */
export function supportedModes(
  option: ModelOption,
  requested: readonly ModelMode[],
): readonly ModelMode[] {
  return availableModes(option.info).filter((mode) => requested.includes(mode));
}

/** The name each {@linkcode ModelThinkingLevel} shows as. */
export const THINKING_LABELS: Readonly<Record<ModelThinkingLevel, string>> = {
  off: "Off",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra High",
  max: "Max",
};

/** The thinking levels an option supports, in order; `["off"]` when it lists none. */
export function thinkingLevelsFor(option: ModelOption | undefined): readonly ModelThinkingLevel[] {
  const supported = option?.thinkingLevels ?? (["off"] as const);
  const ordered = MODEL_THINKING_LEVELS.filter((level) => supported.includes(level));

  return ordered.length === 0 ? ["off"] : ordered;
}

/** `requested` when the option supports it, else its default, else its lowest level. */
export function supportedThinkingLevel(
  option: ModelOption | undefined,
  requested: ModelThinkingLevel | undefined,
): ModelThinkingLevel {
  const levels = thinkingLevelsFor(option);

  if (requested !== undefined && levels.includes(requested)) return requested;

  if (option !== undefined && levels.includes(option.defaultThinking)) {
    return option.defaultThinking;
  }

  return levels[0] ?? "off";
}

/**
 * The provider's fullest usage limit for an option, such as "Anthropic · Weekly limit 40% used".
 */
export function usageLine(
  providers: readonly ModelsProvider[] | undefined,
  option: ModelOption,
): string | undefined {
  const provider = providers?.find((entry) => entry.id === option.provider);

  const fullest = provider?.limits?.windows.toSorted((a, b) => b.used_percent - a.used_percent)[0];

  if (provider === undefined || fullest === undefined) return undefined;

  return `${provider.name} · ${fullest.label} limit ${String(Math.round(fullest.used_percent))}% used`;
}

interface TriggerLabel {
  readonly name: string;
  readonly detail: string | undefined;
}

/** What the picker's button says: the model's name and its thinking level and switches. */
export function modelTriggerLabel(
  option: ModelOption | undefined,
  activeReasoning: ModelThinkingLevel,
  modes: readonly ModelMode[],
): TriggerLabel {
  if (option === undefined) return { name: "Choose a model", detail: undefined };
  const parts: string[] = [];

  if (activeReasoning !== "off" && thinkingLevelsFor(option).length > 1) {
    parts.push(THINKING_LABELS[activeReasoning]);
  }

  parts.push(
    ...MODEL_MODES.filter((mode) => modes.includes(mode)).map((mode) => MODE_LABELS[mode]),
  );

  return { name: option.name, detail: parts.length === 0 ? undefined : parts.join(" · ") };
}

interface PickerGroup {
  readonly id: string;
  readonly label: string;
  readonly disconnected: boolean;
  readonly options: readonly ModelOption[];
}

/** The picker's groups for a search: starred models first, then each provider's. */
export function pickerGroups(
  catalog: ModelCatalog,
  current: ModelOption | undefined,
  search: string,
): PickerGroup[] {
  const needle = search.trim().toLowerCase();
  const providerNames = new Map(catalog.providers.map((provider) => [provider.id, provider.name]));

  const offered = catalog.models.filter(
    (option) =>
      (option.listed || option.key === current?.key) &&
      `${option.name}\n${option.id}\n${providerNames.get(option.provider) ?? ""}`
        .toLowerCase()
        .includes(needle),
  );

  const favorites = offered.filter((option) => option.listed && option.listing === "favorite");

  const providers = catalog.providers.flatMap((provider: ProviderStatus): PickerGroup[] => {
    const options = offered.filter(
      (option) => option.provider === provider.id && !favorites.includes(option),
    );

    return options.length === 0
      ? []
      : [
          {
            id: provider.id,
            label: provider.name,
            disconnected: !provider.configured,
            options,
          },
        ];
  });

  return favorites.length === 0
    ? providers
    : [
        { id: "favorites", label: "Starred", disconnected: false, options: favorites },
        ...providers,
      ];
}
