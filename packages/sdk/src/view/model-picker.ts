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

export interface SessionModel {
  readonly option: ModelOption | undefined;
  readonly modes: readonly ModelMode[];
  readonly thinking: Thinking | undefined;
}

export interface ModelChoice {
  readonly model: ModelRef | undefined;
  readonly thinking: Thinking | undefined;
}

export function chatModelChoice(
  defaults: StoreDefault | undefined,
  chat: { readonly model?: ModelRef | undefined; readonly thinking?: Thinking | undefined },
): ModelChoice {
  return chat.model === undefined
    ? { model: defaults?.model, thinking: chat.thinking ?? defaults?.thinking }
    : { model: chat.model, thinking: chat.thinking };
}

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

export function modelRefFor(option: ModelOption, modes: readonly ModelMode[]): ModelRef {
  return modelWithModes(option.info, modes);
}

export const MODE_LABELS: Readonly<Record<ModelMode, string>> = {
  fast: "Fast",
  daybreak: "Daybreak",
  ultracode: "Ultracode",
};

export function supportedModes(
  option: ModelOption,
  requested: readonly ModelMode[],
): readonly ModelMode[] {
  return availableModes(option.info).filter((mode) => requested.includes(mode));
}

export const THINKING_LABELS: Readonly<Record<ModelThinkingLevel, string>> = {
  off: "Off",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra High",
  max: "Max",
  ultra: "Ultra",
  persistent: "Persistent",
};

export function thinkingLevelsFor(option: ModelOption | undefined): readonly ModelThinkingLevel[] {
  const supported = option?.thinkingLevels ?? (["off"] as const);
  const ordered = MODEL_THINKING_LEVELS.filter((level) => supported.includes(level));

  return ordered.length === 0 ? ["off"] : ordered;
}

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
