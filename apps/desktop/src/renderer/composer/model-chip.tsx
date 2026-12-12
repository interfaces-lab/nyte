import type {
  ModelsModel,
  ModelsProvider,
  ModelsView,
  StoreModel,
  StoreThinking,
} from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { Icon } from "@nyte-ai/ui/icon";
import type { IconName } from "@nyte-ai/ui/icon";
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
  MenuTrigger,
} from "@nyte-ai/ui/menu";
import { menu, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";

const THINKING_ORDER: readonly StoreThinking[] = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
];

const THINKING_LABELS: Readonly<Record<StoreThinking, string>> = {
  off: "Off",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra High",
  max: "Max",
};

const PROVIDER_ICONS: ReadonlyMap<string, IconName> = new Map(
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

const MODEL_POPUP_WIDTH = `min(${menu.modelWidth}, var(--available-width))`;
const PARAMETER_POPUP_WIDTH = `min(${menu.parameterWidth}, var(--available-width))`;

const styles = create({
  trigger: { maxWidth: "100%", flexShrink: 1 },
  label: { display: "flex", minWidth: 0 },
  name: { minWidth: 0 },
  detail: {
    display: "var(--_model-detail-display, inline)",
    flexShrink: 0,
    color: role.contentSecondary,
    whiteSpace: "nowrap",
  },
  chevron: { display: "inline-flex", color: role.contentTertiary },
  popup: {
    width: MODEL_POPUP_WIDTH,
    minWidth: MODEL_POPUP_WIDTH,
    maxWidth: MODEL_POPUP_WIDTH,
    maxHeight: `min(${menu.maxHeight}, var(--available-height))`,
  },
  sub: {
    width: PARAMETER_POPUP_WIDTH,
    minWidth: PARAMETER_POPUP_WIDTH,
    maxWidth: PARAMETER_POPUP_WIDTH,
  },
  empty: {
    paddingInline: menu.itemPaddingInline,
    paddingBlock: space.s2,
    color: role.contentSecondary,
  },
});

interface ResolvedModel {
  readonly provider: ModelsProvider;
  readonly model: ModelsModel;
  readonly key: string;
}

interface ProviderGroup {
  readonly provider: ModelsProvider;
  readonly models: readonly ModelsModel[];
}

function modelKey(model: Pick<StoreModel, "provider" | "id">): string {
  return `${model.provider}/${model.id}`;
}

function providerIcon(providerId: string): IconName {
  return PROVIDER_ICONS.get(providerId) ?? "model-generic";
}

function supportedThinkingLevels(model: ModelsModel | undefined): readonly StoreThinking[] {
  const levels = model?.thinking;
  if (levels === undefined || levels.length === 0) return ["off"];
  const ordered = THINKING_ORDER.filter((level) => levels.includes(level));
  return ordered.length === 0 ? ["off"] : ordered;
}

function defaultThinkingForModel(model: ModelsModel | undefined): StoreThinking {
  const levels = supportedThinkingLevels(model);
  if (model?.default_thinking !== undefined && levels.includes(model.default_thinking)) {
    return model.default_thinking;
  }
  if (levels.includes("medium")) return "medium";
  return levels[0] ?? "off";
}

function findModelInView(
  view: ModelsView,
  target: StoreModel | undefined,
): ResolvedModel | undefined {
  if (target === undefined) return undefined;
  const provider = view.providers.find((entry) => entry.id === target.provider);
  if (provider === undefined) return undefined;

  const exact = provider.models.find((entry) => entry.id === target.id);
  if (exact === undefined) return undefined;

  if (exact.variant !== undefined) {
    const base = provider.models.find((entry) => entry.id === exact.variant?.base);
    if (base !== undefined) {
      return { provider, model: base, key: modelKey({ provider: provider.id, id: base.id }) };
    }
  }

  return { provider, model: exact, key: modelKey({ provider: provider.id, id: exact.id }) };
}

function resolveModel(
  view: ModelsView | undefined,
  selected: StoreModel | undefined,
): ResolvedModel | undefined {
  if (view === undefined) return undefined;

  const explicit = findModelInView(view, selected);
  if (explicit !== undefined) return explicit;

  const fromDefault = findModelInView(view, view.default.model);
  if (fromDefault !== undefined) return fromDefault;

  const hiddenKeys = new Set(
    view.listings.filter((entry) => entry.hidden === true).map((entry) => modelKey(entry.model)),
  );

  for (const provider of view.providers) {
    if (!provider.configured) continue;
    const first = provider.models.find(
      (entry) =>
        entry.variant === undefined &&
        !hiddenKeys.has(modelKey({ provider: provider.id, id: entry.id })),
    );
    if (first !== undefined) {
      return { provider, model: first, key: modelKey({ provider: provider.id, id: first.id }) };
    }
  }

  for (const provider of view.providers) {
    const first = provider.models.find((entry) => entry.variant === undefined);
    if (first !== undefined) {
      return { provider, model: first, key: modelKey({ provider: provider.id, id: first.id }) };
    }
  }

  return undefined;
}

function resolveThinking(
  view: ModelsView | undefined,
  resolved: ResolvedModel | undefined,
  explicitModel: StoreModel | undefined,
  explicitThinking: StoreThinking | undefined,
): StoreThinking {
  const levels = supportedThinkingLevels(resolved?.model);
  if (explicitThinking !== undefined && levels.includes(explicitThinking)) {
    return explicitThinking;
  }

  const defaultModel = view?.default.model;
  const usesDefaultModel =
    resolved !== undefined &&
    (explicitModel === undefined ||
      (defaultModel !== undefined && modelKey(defaultModel) === resolved.key));

  if (
    usesDefaultModel &&
    view?.default.thinking !== undefined &&
    levels.includes(view.default.thinking)
  ) {
    return view.default.thinking;
  }

  return defaultThinkingForModel(resolved?.model);
}

function visibleProviderGroups(
  view: ModelsView | undefined,
  selectedKey: string | undefined,
): readonly ProviderGroup[] {
  if (view === undefined) return [];

  const hiddenKeys = new Set(
    view.listings.filter((entry) => entry.hidden === true).map((entry) => modelKey(entry.model)),
  );

  const groups: ProviderGroup[] = [];

  for (const provider of view.providers) {
    const models = provider.models.filter((entry) => {
      if (entry.variant !== undefined) return false;
      const key = modelKey({ provider: provider.id, id: entry.id });
      if (key === selectedKey) return true;
      return provider.configured && !hiddenKeys.has(key);
    });

    if (models.length > 0) {
      groups.push({ provider, models });
    }
  }

  return groups;
}

export interface ModelChipProps {
  readonly modelsView: ModelsView | undefined;
  readonly model?: StoreModel;
  readonly thinking?: StoreThinking;
  readonly disabled?: boolean;
  readonly onSelectModel?: (model: StoreModel, thinking: StoreThinking) => void;
  readonly onSelectThinking?: (thinking: StoreThinking) => void;
}

export function ModelChip({
  modelsView,
  model,
  thinking,
  disabled = false,
  onSelectModel,
  onSelectThinking,
}: ModelChipProps): ReactElement {
  const resolved = resolveModel(modelsView, model);
  const levels = supportedThinkingLevels(resolved?.model);
  const resolvedThinking = resolveThinking(modelsView, resolved, model, thinking);
  const supportsThinking = levels.length > 1;
  const name = resolved?.model.name ?? model?.id ?? "Choose a model";
  const detail =
    supportsThinking && resolvedThinking !== "off" ? THINKING_LABELS[resolvedThinking] : undefined;

  const groups = visibleProviderGroups(modelsView, resolved?.key);
  const entriesByKey = new Map<
    string,
    { readonly providerId: string; readonly model: ModelsModel }
  >();

  for (const group of groups) {
    for (const entry of group.models) {
      entriesByKey.set(modelKey({ provider: group.provider.id, id: entry.id }), {
        providerId: group.provider.id,
        model: entry,
      });
    }
  }

  const handleModelChange = (value: string): void => {
    const match = entriesByKey.get(value);
    if (match === undefined) return;
    onSelectModel?.(
      { provider: match.providerId, id: match.model.id },
      defaultThinkingForModel(match.model),
    );
  };

  const handleThinkingChange = (value: string): void => {
    const next = levels.find((level) => level === value);
    if (next !== undefined) onSelectThinking?.(next);
  };

  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            disabled={disabled}
            aria-description={`Model: ${detail === undefined ? name : `${name}, ${detail}`}`}
            xstyle={styles.trigger}
          >
            <span {...props(styles.label)}>
              <span {...props(truncate, styles.name)}>{name}</span>
              {detail !== undefined && <span {...props(styles.detail)}>{`\u00A0${detail}`}</span>}
            </span>
            <span {...props(styles.chevron)}>
              <Icon name="chevron-down" size="2xs" />
            </span>
          </Button>
        }
      />
      <MenuContent aria-label="Model" side="top" sideOffset={6} xstyle={styles.popup}>
        {groups.length === 0 ? (
          <div {...props(text.sm, styles.empty)}>No models available</div>
        ) : (
          <MenuRadioGroup value={resolved?.key ?? ""} onValueChange={handleModelChange}>
            {groups.map((group) => (
              <MenuGroup key={group.provider.id}>
                {groups.length > 1 && <MenuGroupLabel>{group.provider.name}</MenuGroupLabel>}
                {group.models.map((entry) => {
                  const key = modelKey({ provider: group.provider.id, id: entry.id });
                  return (
                    <MenuRadioItem key={key} value={key} icon={providerIcon(group.provider.id)}>
                      {entry.name}
                    </MenuRadioItem>
                  );
                })}
              </MenuGroup>
            ))}
          </MenuRadioGroup>
        )}
        {supportsThinking && (
          <>
            <MenuSeparator />
            <MenuSub>
              <MenuSubTrigger icon="lightbulb" value={THINKING_LABELS[resolvedThinking]}>
                Reasoning
              </MenuSubTrigger>
              <MenuSubContent sideOffset={2} xstyle={styles.sub}>
                <MenuRadioGroup value={resolvedThinking} onValueChange={handleThinkingChange}>
                  {levels.map((level) => (
                    <MenuRadioItem key={level} value={level} layout="plain">
                      {THINKING_LABELS[level]}
                    </MenuRadioItem>
                  ))}
                </MenuRadioGroup>
              </MenuSubContent>
            </MenuSub>
          </>
        )}
      </MenuContent>
    </Menu>
  );
}
