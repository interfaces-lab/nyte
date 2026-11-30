import type { Connection, ModelRef } from "@nyte-ai/sdk";
import { useHost } from "../computers/host-context.tsx";
import { findDefaultModel, useAgentDefaults } from "../settings/agent-defaults.ts";
import { useModelCatalog } from "./remote-models.ts";
import { supportedThinkingLevel } from "./thinking.ts";
import type { ThinkingLevel } from "./thinking.ts";

/**
 * The model and thinking level a new chat starts with: the defaults saved in Settings for this
 * host, else the host's default model. Until the catalog loads, the host picks.
 */
export function useStartModel(
  client: Connection,
  enabled: boolean,
): { model: ModelRef | undefined; thinking: ThinkingLevel | undefined } {
  const { scope } = useHost();
  const defaults = useAgentDefaults(scope);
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
