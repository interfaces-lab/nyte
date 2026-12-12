import type {
  ModelsProvider,
  StoreModel as ModelRef,
  StoreThinking as Thinking,
} from "@nyte-ai/sdk/server";
import type { IconName } from "@nyte-ai/ui/icon";
import type { DesktopCatalog, DesktopModelOption, ProviderStatus } from "./model-catalog.ts";
import {
  availableModes,
  MODEL_MODES,
  MODEL_THINKING_LEVELS,
  modelWithModes,
  selectedModes,
} from "./model-modes.ts";
import type { ModelMode, ModelThinkingLevel } from "./model-modes.ts";

function selectedModelOption(
  options: readonly DesktopModelOption[],
  model: ModelRef | undefined,
): { readonly option: DesktopModelOption; readonly modes: readonly ModelMode[] } | undefined {
  if (model === undefined) return undefined;

  for (const option of options) {
    const modes = selectedModes(option.info, model);

    if (modes !== null) return { option, modes };
  }

  return undefined;
}

export interface SessionModel {
  readonly option: DesktopModelOption | undefined;
  readonly modes: readonly ModelMode[];
  readonly thinking: Thinking | undefined;
  readonly steers: boolean;
}

export function sessionModel(
  catalog: Pick<DesktopCatalog, "models"> | undefined,
  choice:
    | { readonly model: ModelRef | undefined; readonly thinking: Thinking | undefined }
    | undefined,
): SessionModel {
  const selected = selectedModelOption(catalog?.models ?? [], choice?.model);

  return {
    option: selected?.option,
    modes: selected?.modes ?? [],
    thinking: choice?.thinking,
    steers: selected?.option.capabilities.steer !== false,
  };
}

export function modelRefFor(option: DesktopModelOption, modes: readonly ModelMode[]): ModelRef {
  return modelWithModes(option.info, modes);
}

export const MODE_LABELS: Readonly<Record<ModelMode, string>> = {
  fast: "Fast",
  daybreak: "Daybreak",
};

/** The switches in `requested` that `option` offers, in `MODEL_MODES` order. */
export function supportedModes(
  option: DesktopModelOption,
  requested: readonly ModelMode[],
): readonly ModelMode[] {
  return availableModes(option.info).filter((mode) => requested.includes(mode));
}

function modeLabels(modes: readonly ModelMode[]): string[] {
  return MODEL_MODES.filter((mode) => modes.includes(mode)).map((mode) => MODE_LABELS[mode]);
}

const PROVIDER_ICONS = new Map<string, IconName>(
  Object.entries({
    anthropic: "model-anthropic",
    antigravity: "agent-antigravity",
    "claude-agent": "provider-claude-code",
    "claude-code": "provider-claude-code",
    "copilot-cli": "provider-copilot",
    devin: "agent-devin",
    droid: "agent-factory",
    fx: "provider-vercel",
    "github-copilot": "provider-copilot",
    glm: "model-zai",
    grok: "grok",
    "kimi-code": "model-kimi",
    "mistral-vibe": "model-mistral",
    openai: "model-openai",
    "openai-codex": "provider-openai-codex",
    opencode: "provider-opencode",
    "opencode-cli": "provider-opencode",
    "opencode-go": "provider-opencode",
    openrouter: "provider-openrouter",
    "vercel-ai-gateway": "provider-vercel",
  } satisfies Record<string, IconName>),
);

function providerIcon(providerId: string): IconName {
  return PROVIDER_ICONS.get(providerId) ?? "model-generic";
}

export function modelIcon(model: ModelRef): IconName {
  return providerIcon(model.provider);
}

export const THINKING_LABELS: Readonly<Record<ModelThinkingLevel, string>> = {
  off: "Off",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra High",
  max: "Max",
};

export function thinkingLevelsFor(
  option: DesktopModelOption | undefined,
): readonly ModelThinkingLevel[] {
  const supported = option?.thinkingLevels ?? (["off"] as const);
  const ordered = MODEL_THINKING_LEVELS.filter((level) => supported.includes(level));

  return ordered.length === 0 ? ["off"] : ordered;
}

export function supportedThinkingLevel(
  option: DesktopModelOption | undefined,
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
  option: DesktopModelOption,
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
  option: DesktopModelOption | undefined,
  activeReasoning: ModelThinkingLevel,
  modes: readonly ModelMode[],
): TriggerLabel {
  if (option === undefined) return { name: "Choose a model", detail: undefined };
  const parts: string[] = [];

  if (activeReasoning !== "off" && thinkingLevelsFor(option).length > 1) {
    parts.push(THINKING_LABELS[activeReasoning]);
  }

  parts.push(...modeLabels(modes));

  return { name: option.name, detail: parts.length === 0 ? undefined : parts.join(" · ") };
}

interface PickerGroup {
  readonly id: string;
  readonly label: string;
  readonly disconnected: boolean;
  readonly options: readonly DesktopModelOption[];
}

export function pickerGroups(
  catalog: DesktopCatalog,
  current: DesktopModelOption | undefined,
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
