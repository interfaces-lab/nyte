import type { ModelRef } from "@nyte-ai/sdk";
import type { HostClient } from "@nyte-ai/sdk/client";
import { findDefaultModel, useAgentDefaults } from "../settings/agent-defaults.ts";
import { useModelCatalog } from "./remote-models.ts";
import { supportedThinkingLevel } from "./thinking.ts";
import type { ThinkingLevel } from "./thinking.ts";

/**
 * The model and thinking level a new chat starts with: the defaults saved in Settings for this
 * host, else the host's default model. Until the catalog loads, the host picks.
 */
export function useStartModel(
  client: HostClient,
  enabled: boolean,
): { model: ModelRef | undefined; thinking: ThinkingLevel | undefined } {
  const defaults = useAgentDefaults();
  const { catalog } = useModelCatalog(client, enabled);

  const model =
    catalog.kind === "ready"
      ? findDefaultModel(catalog.models, catalog.defaultModel, defaults.model)
      : undefined;

  return {
    model: model?.ref,
    thinking: model === undefined ? undefined : supportedThinkingLevel(model, defaults.thinking),
  };
}
