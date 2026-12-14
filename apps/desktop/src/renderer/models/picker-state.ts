import type { ModelsView, StoreModel as ModelRef } from "@nyte-ai/sdk/server";
import {
  chatModelChoice,
  MODE_LABELS,
  MODEL_MODES,
  sessionModel,
  toModelCatalog,
} from "@nyte-ai/sdk/view";
import type { IconName } from "@nyte-ai/ui/icon";

const PROVIDER_ICONS = new Map<string, IconName>(
  Object.entries({
    amp: "agent-amp",
    anthropic: "model-anthropic",
    antigravity: "agent-antigravity",
    "claude-agent": "provider-claude-code",
    "claude-code": "provider-claude-code",
    "codex-cli": "provider-openai-codex",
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
    "opencode-acp": "provider-opencode",
    "opencode-cli": "provider-opencode",
    "opencode-go": "provider-opencode",
    openrouter: "provider-openrouter",
    "vercel-ai-gateway": "provider-vercel",
  } satisfies Record<string, IconName>),
);

export function providerIcon(providerId: string): IconName {
  return PROVIDER_ICONS.get(providerId) ?? "model-generic";
}

export function modelIcon(model: ModelRef): IconName {
  return providerIcon(model.provider);
}

/**
 * A chat's model as a line names it, "Claude Sonnet 4.5 Fast": its name and the switches it has
 * on, or its ID when the server doesn't list it. A chat without a model of its own runs the
 * server's default.
 */
export function modelDisplayName(
  models: ModelsView | undefined,
  model: ModelRef | undefined,
): string | undefined {
  const choice = chatModelChoice(models?.default, { model });

  if (models === undefined || choice.model === undefined) return undefined;
  const { option, modes } = sessionModel(toModelCatalog(models), choice);

  if (option === undefined) return choice.model.id;

  return [
    option.name,
    ...MODEL_MODES.filter((mode) => modes.includes(mode)).map((mode) => MODE_LABELS[mode]),
  ].join(" ");
}
