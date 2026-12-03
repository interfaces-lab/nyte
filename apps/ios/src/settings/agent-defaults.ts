import { Type } from "typebox";
import { Value } from "typebox/value";
import { createMMKV, useMMKVString } from "react-native-mmkv";
import type { ModelInfo } from "@nyte-ai/sdk";
import { MODEL_THINKING_LEVELS } from "@nyte-ai/schema/model";
import type { ThinkingLevel } from "../composer/thinking.ts";
import { supportedThinkingLevel } from "../composer/thinking.ts";
import { useModelCatalog } from "../composer/remote-models.ts";
import { useHost } from "../computers/host-context.tsx";

const store = createMMKV({ id: "nyte.agent-defaults" });

const DefaultsSchema = Type.Object({
  model: Type.Optional(Type.Object({ provider: Type.String(), id: Type.String() })),
  thinking: Type.Optional(Type.Union(MODEL_THINKING_LEVELS.map((level) => Type.Literal(level)))),
});

export interface AgentDefaults {
  readonly model: { readonly provider: string; readonly id: string } | undefined;
  readonly thinking: ThinkingLevel | undefined;
}

function parseDefaults(text: string | undefined): AgentDefaults {
  const value: unknown = text === undefined ? undefined : JSON.parse(text);

  if (!Value.Check(DefaultsSchema, value)) return { model: undefined, thinking: undefined };

  return { model: value.model, thinking: value.thinking };
}

/** The model and thinking level new agents start with on one host. The host's own default applies until you pick one. */
export function useAgentDefaults(scope: string) {
  const [text, setText] = useMMKVString(JSON.stringify([scope, "agent-defaults"]), store);
  const defaults = parseDefaults(text);

  return {
    ...defaults,
    chooseModel: (model: ModelInfo) =>
      setText(JSON.stringify({ model: model.ref, thinking: model.defaultThinking })),
    chooseThinking: (model: ModelInfo | undefined, thinking: ThinkingLevel) =>
      setText(
        JSON.stringify({
          model: defaults.model,
          thinking: supportedThinkingLevel(model, thinking),
        }),
      ),
  };
}

/** The model new agents start with on the connected host, and the name Settings shows for it. */
export function useDefaultModel() {
  const { client, scope } = useHost();
  const defaults = useAgentDefaults(scope);
  const { catalog } = useModelCatalog(client);

  const model =
    catalog.kind === "ready"
      ? findDefaultModel(catalog.models, catalog.defaultModel, defaults.model)
      : undefined;

  const label = model?.name ?? (catalog.kind === "loading" ? "Loading…" : "Host default");

  return { defaults, model, label };
}

export function findDefaultModel(
  models: readonly ModelInfo[],
  fallback: ModelInfo | undefined,
  saved: AgentDefaults["model"],
): ModelInfo | undefined {
  return (
    models.find((model) => model.ref.provider === saved?.provider && model.ref.id === saved.id) ??
    fallback
  );
}
