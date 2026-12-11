import type {
  ModelsCost,
  ModelsLimits,
  ModelsMode,
  ModelsView,
  StoreDefault,
  StoreListing,
  StoreModel,
  StoreThinking,
} from "@nyte-ai/sdk/server";
import type { IconName } from "@nyte-ai/ui/icon";

export const MODEL_THINKING_LEVELS: readonly StoreThinking[] = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
];

export type ModelMode = ModelsMode;

export const MODEL_MODES: readonly ModelMode[] = ["fast", "daybreak"];

export type PickerListing = "shown" | "favorite" | "hidden";

export interface PickerModelOption {
  readonly key: string;
  readonly provider: string;
  readonly id: string;
  readonly name: string;
  readonly contextWindow: number;
  readonly maxTokens?: number;
  readonly images?: boolean;
  readonly agent: boolean;
  readonly thinkingLevels: readonly StoreThinking[];
  readonly defaultThinking: StoreThinking;
  readonly cost?: ModelsCost;
  readonly variants: readonly { id: string; modes: readonly ModelMode[] }[];
  readonly availableModes: readonly ModelMode[];
  readonly steers: boolean;
  readonly listing: PickerListing;
  readonly listed: boolean;
  readonly status?: string;
}

export interface PickerProviderStatus {
  readonly id: string;
  readonly name: string;
  readonly agent: boolean;
  readonly configured: boolean;
  readonly limits?: ModelsLimits;
}

export interface PickerCatalog {
  readonly connected: boolean;
  readonly providers: readonly PickerProviderStatus[];
  readonly models: readonly PickerModelOption[];
  readonly defaults?: StoreDefault;
}

export interface SessionModel {
  readonly option: PickerModelOption | undefined;
  readonly modes: readonly ModelMode[];
  readonly thinking: StoreThinking | undefined;
  readonly steers: boolean;
}

export interface TriggerLabel {
  readonly name: string;
  readonly detail: string | undefined;
}

export interface PickerGroup {
  readonly id: string;
  readonly label: string;
  readonly disconnected: boolean;
  readonly options: readonly PickerModelOption[];
}

export function modelKey(model: Pick<StoreModel, "provider" | "id">): string {
  return `${model.provider}/${model.id}`;
}

function listingStatus(entry: StoreListing | undefined): PickerListing {
  if (entry?.hidden === true) return "hidden";

  if (entry?.starred === true) return "favorite";

  return "shown";
}

function defaultThinkingFor(levels: readonly StoreThinking[] | undefined): StoreThinking {
  const ordered =
    levels === undefined ? [] : MODEL_THINKING_LEVELS.filter((level) => levels.includes(level));

  if (ordered.length === 0) return "off";

  if (ordered.includes("medium")) return "medium";

  return ordered[0] ?? "off";
}

export function catalogFromModelsView(view: ModelsView | undefined): PickerCatalog | undefined {
  if (view === undefined) return undefined;

  const listingMap = new Map<string, StoreListing>();

  for (const entry of view.listings) {
    listingMap.set(modelKey(entry.model), entry);
  }

  const providers: PickerProviderStatus[] = view.providers.map((provider) => ({
    id: provider.id,
    name: provider.name,
    agent: provider.agent === true,
    configured: provider.configured,
    ...(provider.limits === undefined ? {} : { limits: provider.limits }),
  }));

  const models: PickerModelOption[] = view.providers.flatMap((provider) => {
    const byBase = Map.groupBy(
      provider.models.flatMap(({ id, variant }) =>
        variant === undefined ? [] : [{ id, ...variant }],
      ),
      (variant) => variant.base,
    );
    return provider.models
      .filter((model) => model.variant === undefined)
      .map((model): PickerModelOption => {
        const key = modelKey({ provider: provider.id, id: model.id });
        const listing = listingStatus(listingMap.get(key));
        const variants = byBase.get(model.id) ?? [];
        const thinkingLevels =
          model.thinking !== undefined && model.thinking.length > 0
            ? model.thinking
            : (["off"] as const);

        return {
          key,
          provider: provider.id,
          id: model.id,
          name: model.name,
          contextWindow: model.context_window,
          maxTokens: model.max_tokens,
          images: model.images,
          agent: provider.agent === true,
          thinkingLevels,
          defaultThinking: model.default_thinking ?? defaultThinkingFor(thinkingLevels),
          cost: model.cost,
          variants,
          availableModes: MODEL_MODES.filter(
            (mode) =>
              model.modes?.includes(mode) &&
              variants.some((variant) => variant.modes.includes(mode)),
          ),
          steers: model.steer ?? true,
          listing,
          listed: provider.configured && listing !== "hidden",
          ...(model.status === undefined ? {} : { status: model.status }),
        };
      });
  });

  return {
    connected: view.connected,
    providers,
    models,
    defaults: view.default,
  };
}

export function selectedModelOption(
  options: readonly PickerModelOption[],
  model: StoreModel | undefined,
): { readonly option: PickerModelOption; readonly modes: readonly ModelMode[] } | undefined {
  if (model === undefined) return undefined;

  const key = modelKey(model);
  const exact = options.find((option) => option.key === key);

  if (exact !== undefined) return { option: exact, modes: [] };

  for (const option of options) {
    if (option.provider !== model.provider) continue;

    const variant = option.variants.find((entry) => entry.id === model.id);
    if (variant !== undefined) return { option, modes: variant.modes };
  }

  return undefined;
}

export function sessionModel(
  catalog: Pick<PickerCatalog, "models"> | undefined,
  choice:
    | { readonly model: StoreModel | undefined; readonly thinking: StoreThinking | undefined }
    | undefined,
): SessionModel {
  const selected = selectedModelOption(catalog?.models ?? [], choice?.model);

  return {
    option: selected?.option,
    modes: selected?.modes ?? [],
    thinking: choice?.thinking,
    steers: selected?.option.steers !== false,
  };
}

export function draftModel(
  choice: { readonly model?: StoreModel } | undefined,
  defaults: StoreDefault | undefined,
): StoreModel | undefined {
  return choice?.model ?? defaults?.model;
}

export function modelRefFor(option: PickerModelOption, modes: readonly ModelMode[]): StoreModel {
  const enabled = supportedModes(option, modes);

  if (enabled.length === 0) return { provider: option.provider, id: option.id };

  const variant = option.variants.find(
    ({ modes }) => modes.length === enabled.length && modes.every((mode) => enabled.includes(mode)),
  );
  return { provider: option.provider, id: variant?.id ?? option.id };
}

export const MODE_LABELS: Readonly<Record<ModelMode, string>> = {
  fast: "Fast",
  daybreak: "Daybreak",
};

/** The switches in `requested` that `option` offers, in `MODEL_MODES` order. */
export function supportedModes(
  option: PickerModelOption,
  requested: readonly ModelMode[],
): readonly ModelMode[] {
  return MODEL_MODES.filter(
    (mode) => option.availableModes.includes(mode) && requested.includes(mode),
  );
}

function modeLabels(modes: readonly ModelMode[]): string[] {
  return MODEL_MODES.filter((mode) => modes.includes(mode)).map((mode) => MODE_LABELS[mode]);
}

export function modelDisplayName(
  catalog: PickerCatalog | undefined,
  model: StoreModel | undefined,
): string | undefined {
  if (model === undefined) return undefined;

  const selected = selectedModelOption(catalog?.models ?? [], model);

  if (selected === undefined) return model.id;

  return [selected.option.name, ...modeLabels(selected.modes)].join(" ");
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

export function providerIcon(providerId: string): IconName {
  return PROVIDER_ICONS.get(providerId) ?? "model-generic";
}

export function modelIcon(model: Pick<StoreModel, "provider">): IconName {
  return providerIcon(model.provider);
}

export const THINKING_LABELS: Readonly<Record<StoreThinking, string>> = {
  off: "Off",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra High",
  max: "Max",
};

export function thinkingLevelsFor(option: PickerModelOption | undefined): readonly StoreThinking[] {
  const supported = option?.thinkingLevels ?? (["off"] as const);
  const ordered = MODEL_THINKING_LEVELS.filter((level) => supported.includes(level));

  return ordered.length === 0 ? ["off"] : ordered;
}

export function supportedThinkingLevel(
  option: PickerModelOption | undefined,
  requested: StoreThinking | undefined,
): StoreThinking {
  const levels = thinkingLevelsFor(option);

  if (requested !== undefined && levels.includes(requested)) return requested;

  if (option !== undefined && levels.includes(option.defaultThinking)) {
    return option.defaultThinking;
  }

  return levels[0] ?? "off";
}

export function usageLine(
  providers: readonly PickerProviderStatus[] | undefined,
  option: PickerModelOption,
): string | undefined {
  const provider = providers?.find((entry) => entry.id === option.provider);
  const windows = provider?.limits?.windows;

  if (provider === undefined || windows === undefined || windows.length === 0) return undefined;

  const fullest = windows.toSorted((left, right) => right.used_percent - left.used_percent)[0];

  if (fullest === undefined) return undefined;

  return `${provider.name} · ${fullest.label} limit ${String(Math.round(fullest.used_percent))}% used`;
}

export function modelTriggerLabel(
  option: PickerModelOption | undefined,
  activeReasoning: StoreThinking,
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

export function pickerGroups(
  catalog: PickerCatalog,
  current: PickerModelOption | undefined,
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

  const providers = catalog.providers.flatMap((provider): PickerGroup[] => {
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
